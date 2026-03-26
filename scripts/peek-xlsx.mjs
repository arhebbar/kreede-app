import XLSX from "xlsx";
import { readFileSync } from "fs";

const files = [
  "c:/Users/Randhir/Downloads/KREEDE2026-Registrations.xlsx",
  "c:/Users/Randhir/Downloads/AUCTION_SHEET2026.xlsx",
];

for (const path of files) {
  console.log("\n==========", path, "==========");
  const buf = readFileSync(path);
  const wb = XLSX.read(buf, { type: "buffer", cellDates: true });
  console.log("Sheets:", wb.SheetNames);
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    const data = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" });
    console.log("\n---", name, "rows:", data.length, "---");
    const preview = data.slice(0, 25);
    for (let i = 0; i < preview.length; i++) {
      console.log(String(i).padStart(3), JSON.stringify(preview[i]));
    }
  }
}
