import { buildSubmissionXml, type FormSchema } from "@fastmapper/core";
import { File, Paths } from "expo-file-system";
import { kvGet, kvSet, setSubmissionStatus, submissionsByStatus } from "./db";

/**
 * Push finalised submissions to ODK Central (or a KoboToolbox KoboCAT
 * endpoint) over OpenRosa. Uses an ODK Central App User token URL:
 *   https://central.example.org/v1/key/<token>/projects/<projectId>
 */

export async function getOdkTarget(): Promise<string | null> {
  return kvGet("odk_target");
}

export async function setOdkTarget(url: string): Promise<void> {
  await kvSet("odk_target", url.trim().replace(/\/+$/, ""));
}

export async function submitOutbox(forms: Map<string, FormSchema>): Promise<{ sent: number; failed: number }> {
  const target = await getOdkTarget();
  if (!target) throw new Error("Set an ODK Central / Kobo server link in Account first.");
  let sent = 0;
  let failed = 0;
  for (const s of await submissionsByStatus("final")) {
    const form = forms.get(s.formId);
    if (!form) continue;
    const xml = buildSubmissionXml(form, s.values, { instanceId: s.id });
    // React Native's FormData uploads file parts by URI, so stage the XML in the cache dir.
    const file = new File(Paths.cache, `${s.id.replace(/[^\w-]/g, "_")}.xml`);
    file.write(xml);
    const body = new FormData();
    body.append("xml_submission_file", { uri: file.uri, name: "submission.xml", type: "text/xml" } as unknown as Blob);
    try {
      const res = await fetch(`${target}/submission`, { method: "POST", headers: { "X-OpenRosa-Version": "1.0" }, body });
      // 409 = already received (duplicate instanceID) → treat as sent; avoids Kobo-style duplicates.
      if (res.status === 201 || res.status === 200 || res.status === 202 || res.status === 409) {
        await setSubmissionStatus(s.id, "sent");
        sent++;
      } else failed++;
    } catch {
      failed++;
    }
  }
  return { sent, failed };
}
