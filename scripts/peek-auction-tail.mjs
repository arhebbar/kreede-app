import XLSX from "xlsx";
import { readFileSync } from "fs";

const path = "c:/Users/Randhir/Downloads/AUCTION_SHEET2026.xlsx";
const buf = readFileSync(path);
const wb = XLSX.read(buf, { type: "buffer" });
const ws = wb.Sheets["Auction Sheet"];
const data = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" });
console.log("Total rows:", data.length);
for (let i = Math.max(0, data.length - 30); i < data.length; i++) {
  console.log(i, JSON.stringify(data[i]));
}
// First 5 rows for header context
console.log("\nFirst rows:");
for (let i = 0; i < 5; i++) console.log(i, JSON.stringify(data[i]));
