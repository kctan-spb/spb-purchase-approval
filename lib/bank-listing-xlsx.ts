import ExcelJS from "exceljs";
import { listingHeaders, listingRows, BANK_FORMATS, type BankFormat, type BatchLine } from "./bank-listing.ts";

/**
 * One sheet named after the batch. Text columns (account number, payment reference, reference no.) are TEXT cells
 * so Excel never drops leading zeros or switches to scientific notation. Amounts are numeric with a 0.00 format.
 * Header row is bold; there is no total row.
 */
export async function listingXlsx(
  batchNo: string,
  lines: BatchLine[],
  format: BankFormat = BANK_FORMATS.listing,
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Selangor Properties Purchase Approvals";
  wb.created = new Date();
  const sheetName = batchNo.replace(/[\[\]:*?/\\]/g, "-").slice(0, 31) || "Payments";
  const ws = wb.addWorksheet(sheetName);

  ws.columns = format.columns.map((c) => ({ width: c.width }));
  const header = ws.addRow(listingHeaders(format));
  header.font = { bold: true };
  header.alignment = { vertical: "middle" };
  ws.views = [{ state: "frozen", ySplit: 1 }];

  for (const values of listingRows(lines, format)) {
    const row = ws.addRow([]);
    format.columns.forEach((c, i) => {
      const cell = row.getCell(i + 1);
      const v = values[i];
      if (c.kind === "amount") {
        cell.value = Number(v) / 100;
        cell.numFmt = "0.00";
      } else if (c.kind === "integer") {
        cell.value = Number(v);
        cell.numFmt = "0";
      } else {
        cell.value = String(v);
        cell.numFmt = "@";
        cell.alignment = { horizontal: "left" };
      }
    });
  }

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf as ArrayBuffer);
}
