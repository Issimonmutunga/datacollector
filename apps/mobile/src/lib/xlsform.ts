import { parseXlsForm, type FormSchema, type Row } from "@fastmapper/core";
import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";
import * as XLSX from "xlsx";

/** Let the user pick an .xlsx XLSForm and parse it on-device. */
export async function pickAndParseXlsForm(): Promise<FormSchema | null> {
  const picked = await DocumentPicker.getDocumentAsync({
    type: ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/vnd.ms-excel"],
    copyToCacheDirectory: true,
  });
  if (picked.canceled || !picked.assets[0]) return null;
  const base64 = await new File(picked.assets[0].uri).base64();
  const wb = XLSX.read(base64, { type: "base64" });
  const sheet = (name: string): Row[] | undefined => {
    const ws = wb.Sheets[name];
    return ws ? (XLSX.utils.sheet_to_json(ws, { defval: "" }) as Row[]) : undefined;
  };
  const survey = sheet("survey");
  if (!survey) throw new Error("This file has no 'survey' sheet — is it an XLSForm?");
  return parseXlsForm({ survey, choices: sheet("choices"), settings: sheet("settings") });
}
