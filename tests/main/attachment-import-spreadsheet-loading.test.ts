import { expect, it, vi } from "vitest";

const spreadsheetLoaded = vi.hoisted(() => vi.fn());

vi.mock("xlsx", async (importOriginal) => {
  spreadsheetLoaded();
  return await importOriginal<typeof import("xlsx")>();
});

it("loads the spreadsheet parser only to validate a spreadsheet", async () => {
  const { prepareAttachmentImport, validateAttachmentImport } = await import("../../src/main/attachment-import");
  const text = { name: "notes.txt", mimeType: "text/plain", data: Buffer.from("notes") };
  prepareAttachmentImport(text);
  await validateAttachmentImport(text);
  expect(spreadsheetLoaded).not.toHaveBeenCalled();

  const { utils, write } = await vi.importActual<typeof import("xlsx")>("xlsx");
  const workbook = utils.book_new();
  utils.book_append_sheet(workbook, utils.aoa_to_sheet([["Quarter", "Revenue"], ["Q1", 1]]), "Forecast");
  const validated = await validateAttachmentImport({
    name: "forecast.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    data: write(workbook, { type: "buffer", bookType: "xlsx", compression: true }) as Buffer,
  });
  expect(validated.displayName).toBe("forecast.xlsx");
  expect(spreadsheetLoaded).toHaveBeenCalledOnce();
});
