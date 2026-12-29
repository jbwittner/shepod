import { createHash } from "node:crypto";
import { PassThrough } from "node:stream";

import { ATTACHMENT_SIZE_MAX, AttachmentSchema } from "@jbwittner/shepod-common";
import { afterEach, describe, expect, it, vi } from "vitest";

import { attachmentsUnderTest, pngOf, settle } from "../../helpers.ts";

/** How long the core waits for a file. */
const UPLOAD_TIMEOUT_MS = 120_000;

/** A body that is received whole. */
function bodyOf(content: Buffer): PassThrough {
  const body = new PassThrough();
  body.end(content);
  return body;
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("AttachmentsService.upload", () => {
  it("keeps the file, described by its content and not by its name", async () => {
    const { service, store } = attachmentsUnderTest();
    const image = pngOf(640, 400);
    const shown = await service.upload("page.html", bodyOf(image));
    expect(AttachmentSchema.parse(shown)).toEqual({
      id: shown.id,
      name: "page.html",
      mediaType: "image/png",
      size: image.length,
      width: 640,
      height: 400,
    });
    const stored = await store.read(shown.id);
    expect(stored?.content.equals(image)).toBe(true);
    const digest = createHash("sha256").update(image).digest("hex");
    expect(stored?.attachment.digest).toBe(digest);
  });

  it("logs the id and the size of a file, never its name", async () => {
    const write = vi.spyOn(console, "log").mockImplementation(() => {});
    const { service } = attachmentsUnderTest();
    const { id } = await service.upload("my-secret.txt", bodyOf(Buffer.from("content")));
    const logged = write.mock.calls.map(([line]) => String(line)).join("");
    expect(logged).toContain(id);
    expect(logged).not.toContain("my-secret");
  });

  it("accepts an empty file, and one of the largest size", async () => {
    const { service } = attachmentsUnderTest();
    expect(await service.upload("empty", bodyOf(Buffer.alloc(0)))).toMatchObject({ size: 0 });
    const largest = bodyOf(Buffer.alloc(ATTACHMENT_SIZE_MAX));
    expect(await service.upload("largest", largest)).toMatchObject({ size: ATTACHMENT_SIZE_MAX });
  });

  it("refuses a larger file as soon as it is known, before its end", async () => {
    const { service, store } = attachmentsUnderTest();
    const announced = new PassThrough();
    await expect(
      service.upload("announced", announced, ATTACHMENT_SIZE_MAX + 1),
    ).rejects.toMatchObject({ name: "AttachmentTooLargeError" });
    const silent = new PassThrough();
    const uploading = service.upload("silent", silent);
    silent.write(Buffer.alloc(ATTACHMENT_SIZE_MAX + 1));
    await expect(uploading).rejects.toMatchObject({ name: "AttachmentTooLargeError" });
    expect(store.storedNames()).toEqual([]);
  });

  it("keeps nothing of a file whose sender leaves", async () => {
    const { service, store } = attachmentsUnderTest();
    const body = new PassThrough();
    const uploading = service.upload("cut", body);
    body.write("start");
    body.destroy(new Error("aborted"));
    await expect(uploading).rejects.toMatchObject({ name: "UploadCutError" });
    const gone = new PassThrough();
    gone.destroy();
    await expect(service.upload("gone", gone)).rejects.toMatchObject({ name: "UploadCutError" });
    expect(store.storedNames()).toEqual([]);
  });

  it("gives up a file that takes too long", async () => {
    vi.useFakeTimers();
    const { service } = attachmentsUnderTest();
    const uploading = service.upload("slow", new PassThrough());
    const refused = expect(uploading).rejects.toMatchObject({ name: "UploadCutError" });
    await vi.advanceTimersByTimeAsync(UPLOAD_TIMEOUT_MS);
    await refused;
  });

  it("reads two files at once, and the third one after them", async () => {
    vi.useFakeTimers();
    const { service, store } = attachmentsUnderTest();
    const bodies = [new PassThrough(), new PassThrough(), new PassThrough()];
    const uploads = bodies.map((body, index) => service.upload(`file-${index}`, body));
    await settle();
    expect(bodies.map((body) => body.listenerCount("data"))).toEqual([1, 1, 0]);
    bodies[2]?.end("third");
    bodies[1]?.end("second");
    await uploads[1];
    await uploads[2];
    expect(store.storedNames()).toEqual(["file-1", "file-2"]);
    bodies[0]?.end("first");
    await uploads[0];
  });
});
