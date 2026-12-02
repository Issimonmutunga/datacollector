import { parseXlsForm, type Row } from "../src/form";

/** A realistic household-registration XLSForm (as SheetJS would give us the rows). */
export const surveyRows: Row[] = [
  { type: "text", name: "enumerator", "label::English (en)": "Enumerator name", "label::Kiswahili (sw)": "Jina la mdadisi" },
  { type: "begin_group", name: "respondent", "label::English (en)": "Respondent" },
  { type: "text", name: "full_name", "label::English (en)": "Full name", "label::Kiswahili (sw)": "Jina kamili", required: "yes" },
  { type: "date", name: "dob", "label::English (en)": "Date of birth", "label::Kiswahili (sw)": "Tarehe ya kuzaliwa" },
  { type: "select_one sex", name: "sex", "label::English (en)": "Sex", "label::Kiswahili (sw)": "Jinsia" },
  { type: "text", name: "id_no", "label::English (en)": "National ID number", "fastmapper::synonyms": "ID No.;Kitambulisho" },
  { type: "text", name: "phone", "label::English (en)": "Phone number", "label::Kiswahili (sw)": "Nambari ya simu" },
  { type: "end_group" },
  { type: "select_one county", name: "county", "label::English (en)": "County" },
  { type: "select_one subcounty", name: "subcounty", "label::English (en)": "Sub-county", choice_filter: "county=${county}" },
  { type: "integer", name: "hh_size", "label::English (en)": "Household size" },
  { type: "select_one water", name: "water_source", "label::English (en)": "Main water source" },
  { type: "text", name: "notes", "label::English (en)": "Notes", "fastmapper::scan": "no" },
  { type: "geopoint", name: "location", "label::English (en)": "GPS" },
  { type: "note", name: "thanks", "label::English (en)": "Thank you" },
];

export const choiceRows: Row[] = [
  { list_name: "sex", name: "male", "label::English (en)": "Male", "label::Kiswahili (sw)": "Mwanaume" },
  { list_name: "sex", name: "female", "label::English (en)": "Female", "label::Kiswahili (sw)": "Mwanamke" },
  { list_name: "county", name: "kiambu", "label::English (en)": "Kiambu" },
  { list_name: "county", name: "nairobi", "label::English (en)": "Nairobi" },
  { list_name: "county", name: "kisumu", "label::English (en)": "Kisumu" },
  { list_name: "subcounty", name: "limuru", "label::English (en)": "Limuru", county: "kiambu" },
  { list_name: "subcounty", name: "thika", "label::English (en)": "Thika Town", county: "kiambu" },
  { list_name: "subcounty", name: "westlands", "label::English (en)": "Westlands", county: "nairobi" },
  { list_name: "subcounty", name: "kisumu_east", "label::English (en)": "Kisumu East", county: "kisumu" },
  { list_name: "water", name: "piped_water", "label::English (en)": "Piped water", "label::Kiswahili (sw)": "Maji ya bomba" },
  { list_name: "water", name: "borehole", "label::English (en)": "Borehole", "label::Kiswahili (sw)": "Kisima kirefu" },
  { list_name: "water", name: "river", "label::English (en)": "River / stream", "label::Kiswahili (sw)": "Mto" },
];

export const settingsRows: Row[] = [
  { form_id: "hh_registration", version: "2026120201", form_title: "Household registration", default_language: "English (en)" },
];

export const householdForm = () => parseXlsForm({ survey: surveyRows, choices: choiceRows, settings: settingsRows });
