import { expect, test } from "bun:test";
import { checkEndpointUrl } from "../src/runtime.ts";

test("plain http is only allowed for this computer and the local network", () => {
	for (const url of ["http://localhost:11434/v1", "http://127.0.0.1:8080", "http://[::1]:1234/v1", "http://192.168.1.20:8000", "http://10.0.0.5/v1", "http://100.88.1.2:9000", "http://mybox:8000/v1", "http://nas.local/v1", "https://api.example.com/v1"])
		expect(() => checkEndpointUrl(url)).not.toThrow();
});

test("plain http to a remote host is refused with a clear message", () => {
	for (const url of ["http://api.example.com/v1", "http://93.184.215.14/v1", "http://localhost.evil.com/v1"])
		expect(() => checkEndpointUrl(url)).toThrow("Use https:// for a remote endpoint so your key isn't sent in the clear");
});
