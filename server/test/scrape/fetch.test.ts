import { lookup } from "node:dns/promises";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { isPublicAddress } from "../../src/scrape/address.js";
import { download, USER_AGENT } from "../../src/scrape/fetch.js";
import { startServer } from "./localServer.js";

vi.mock("node:dns/promises", { spy: true });

const HTML = { "content-type": "text/html; charset=utf-8" };

/** Makes DNS answer with the given addresses. */
function mockDns(...addresses: string[]) {
  const answer = addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  vi.mocked(lookup).mockResolvedValue(answer as never);
}

beforeEach(() => vi.stubEnv("ALLOW_PRIVATE_HOSTS", "true"));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.mocked(lookup).mockReset();
});

test.each([
  "0.0.0.0", "10.1.2.3", "100.64.0.1", "127.0.0.1", "169.254.169.254", "172.31.0.1", "192.168.1.1",
  "224.0.0.1", "255.255.255.255", "::", "::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "64:ff9b::7f00:1",
  "fc00::1", "fe80::1", "fe80::1%eth0", "ff02::1", "2002:7f00:1::", "2001::1", "nonsense",
])("%s is not public", (address) => expect(isPublicAddress(address)).toBe(false));

test.each(["1.1.1.1", "172.32.0.1", "100.128.0.1", "2606:4700::1111", "2001:4860:4860::8888"])(
  "%s is public", (address) => expect(isPublicAddress(address)).toBe(true),
);

describe("address checks", () => {
  beforeEach(() => vi.stubEnv("ALLOW_PRIVATE_HOSTS", ""));

  test.each(["nonsense", "ftp://shop.cz/", "file:///etc/passwd", "http://user:pass@shop.cz/"])(
    "rejects %s as invalid", async (url) => {
      await expect(download(url)).rejects.toMatchObject({ code: "INVALID_URL" });
    },
  );

  test.each(["http://127.0.0.1/", "http://2130706433/", "http://0x7f.1/", "http://[::1]/", "http://[::ffff:127.0.0.1]/"])(
    "blocks %s", async (url) => {
      const actual = await vi.importActual<typeof import("node:dns/promises")>("node:dns/promises");
      vi.mocked(lookup).mockImplementation(actual.lookup as never);
      await expect(download(url)).rejects.toMatchObject({ code: "BLOCKED_ADDRESS" });
    },
  );

  test("blocks custom ports", async () => {
    mockDns("1.1.1.1");
    await expect(download("http://shop.test:6379/")).rejects.toMatchObject({ code: "BLOCKED_ADDRESS" });
  });

  test("blocks a host when any of its addresses is private", async () => {
    mockDns("1.1.1.1", "10.0.0.1");
    await expect(download("http://shop.test/")).rejects.toMatchObject({ code: "BLOCKED_ADDRESS" });
  });
});

test("connects to the address that was checked, without a second DNS query", async () => {
  mockDns("127.0.0.1");
  const { port } = await startServer((request, response) => {
    response.writeHead(200, HTML).end(`${request.headers.host} ${request.headers["user-agent"]}`);
  });
  // shop.test does not exist, so this only works through the pinned address.
  const page = await download(`http://shop.test:${port}/`);
  expect(page.text).toBe(`shop.test:${port} ${USER_AGENT}`);
  expect(lookup).toHaveBeenCalledTimes(1);
});

test("checks redirect targets again", async () => {
  mockDns("127.0.0.1");
  let requests = 0;
  const { url } = await startServer((_request, response) => {
    requests++;
    vi.stubEnv("ALLOW_PRIVATE_HOSTS", ""); // the second hop runs with protection on
    response.writeHead(302, { location: "http://internal.test/" }).end();
  });
  await expect(download(url)).rejects.toMatchObject({ code: "BLOCKED_ADDRESS" });
  expect(requests).toBe(1);
});

test("follows at most five redirects and reports each hop", async () => {
  mockDns("127.0.0.1");
  const { url } = await startServer((request, response) => {
    const left = Number(request.url!.slice(1));
    if (left > 0) response.writeHead(301, { location: `/${left - 1}` }).end();
    else response.writeHead(200, HTML).end("done");
  });
  const hops: string[] = [];
  const page = await download(`${url}/5`, { beforeRequest: async (hop) => void hops.push(hop.pathname) });
  expect(page).toMatchObject({ text: "done", url: { pathname: "/0" } });
  expect(hops).toEqual(["/5", "/4", "/3", "/2", "/1", "/0"]);
  await expect(download(`${url}/6`)).rejects.toMatchObject({ code: "FETCH_FAILED" });
});

test("stops at 3 MB even when the compressed response is tiny", async () => {
  mockDns("127.0.0.1");
  const { url } = await startServer((_request, response) => {
    response.writeHead(200, { ...HTML, "content-encoding": "gzip" }).end(gzipSync(Buffer.alloc(4 * 1024 * 1024)));
  });
  await expect(download(url)).rejects.toMatchObject({ code: "TOO_LARGE" });
});

test("times out when the body never ends", async () => {
  mockDns("127.0.0.1");
  const { url } = await startServer((_request, response) => {
    response.writeHead(200, HTML).write("<html>");
  });
  await expect(download(url, { timeoutMs: 200 })).rejects.toMatchObject({
    code: "FETCH_FAILED", message: expect.stringContaining("too long"),
  });
});

test("accepts only HTML when asked to", async () => {
  mockDns("127.0.0.1");
  const { url } = await startServer((_request, response) => {
    response.writeHead(200, { "content-type": "application/pdf" }).end("%PDF");
  });
  await expect(download(url, { htmlOnly: true })).rejects.toMatchObject({ code: "FETCH_FAILED" });
});

test.each([
  ["header", "text/html; charset=windows-1250", ""],
  ["meta tag", "text/html", '<meta http-equiv="Content-Type" content="text/html; charset=windows-1250">'],
])("decodes windows-1250 declared in the %s", async (_where, contentType, meta) => {
  mockDns("127.0.0.1");
  const { url } = await startServer((_request, response) => {
    // "Kč š" in windows-1250
    response.writeHead(200, { "content-type": contentType })
      .end(Buffer.concat([Buffer.from(meta), Buffer.from([0x4b, 0xe8, 0x20, 0x9a])]));
  });
  expect((await download(url)).text).toBe(`${meta}Kč š`);
});
