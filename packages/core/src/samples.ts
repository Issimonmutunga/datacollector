import { parseXlsForm, type FormSchema } from "./form";

/** Household-registration sample form (EN + SW, cascading county → sub-county). Used by the app before any XLSForm is imported and by the web demos. */
export function sampleHouseholdForm(): FormSchema {
  return parseXlsForm({
    settings: [{ form_id: "fm_household_demo", version: "1", form_title: "Household registration (demo)", default_language: "English (en)" }],
    survey: [
      { type: "text", name: "enumerator", "label::English (en)": "Enumerator name", "label::Kiswahili (sw)": "Jina la mdadisi" },
      { type: "begin_group", name: "respondent" },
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
      { type: "geopoint", name: "hh_location", "label::English (en)": "Household location", "label::Kiswahili (sw)": "Mahali pa kaya" },
      { type: "geoshape", name: "farm_plot", "label::English (en)": "Farm plot boundary", "label::Kiswahili (sw)": "Mpaka wa shamba" },
      { type: "text", name: "notes", "label::English (en)": "Notes", "fastmapper::scan": "no" },
    ],
    choices: [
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
    ],
  });
}
