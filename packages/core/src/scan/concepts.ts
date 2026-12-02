/**
 * Built-in multilingual alias dictionary (EN / FR / SW) for common field
 * concepts. A form field is linked to a concept when its name/labels match;
 * then all the concept's aliases are used to find its label on a scanned page.
 *
 * Forms can add their own with the XLSForm column `fastmapper::synonyms`.
 */
export interface Concept {
  id: string;
  aliases: string[];
  /** Preferred parser when the field type is plain text. */
  kind?: "phone" | "email" | "date" | "number" | "name" | "id" | "sex";
}

export const CONCEPTS: Concept[] = [
  { id: "full_name", kind: "name", aliases: ["name", "full name", "names", "jina", "majina", "jina kamili", "nom", "nom complet", "nom et prenom", "names in full"] },
  { id: "surname", kind: "name", aliases: ["surname", "last name", "family name", "jina la ukoo", "nom de famille"] },
  { id: "given_names", kind: "name", aliases: ["given names", "first name", "first names", "other names", "prenom", "prenoms", "jina la kwanza"] },
  { id: "date_of_birth", kind: "date", aliases: ["date of birth", "dob", "d o b", "birth date", "born", "tarehe ya kuzaliwa", "date de naissance", "ne le", "nee le"] },
  { id: "sex", kind: "sex", aliases: ["sex", "gender", "jinsia", "sexe", "genre"] },
  { id: "id_number", kind: "id", aliases: ["id number", "id no", "national id", "identity number", "id", "nin", "kitambulisho", "nambari ya kitambulisho", "numero d identite", "no d identite", "document number", "passport number", "passport no"] },
  { id: "phone", kind: "phone", aliases: ["phone", "phone number", "telephone", "tel", "mobile", "cell", "simu", "nambari ya simu", "numero de telephone", "portable"] },
  { id: "email", kind: "email", aliases: ["email", "e mail", "barua pepe", "courriel"] },
  { id: "nationality", aliases: ["nationality", "citizenship", "uraia", "nationalite"] },
  { id: "date_of_issue", kind: "date", aliases: ["date of issue", "issue date", "issued", "tarehe ya kutolewa", "date de delivrance"] },
  { id: "date_of_expiry", kind: "date", aliases: ["date of expiry", "expiry date", "expires", "valid until", "date d expiration"] },
  { id: "county", aliases: ["county", "kaunti", "region", "province", "mkoa", "departement"] },
  { id: "sub_county", aliases: ["sub county", "subcounty", "district", "wilaya", "kaunti ndogo", "arrondissement"] },
  { id: "ward", aliases: ["ward", "wadi", "commune"] },
  { id: "village", aliases: ["village", "kijiji", "location", "eneo", "localite"] },
  { id: "address", aliases: ["address", "anwani", "adresse", "postal address", "residence", "makazi"] },
  { id: "place_of_birth", aliases: ["place of birth", "mahali pa kuzaliwa", "lieu de naissance", "district of birth"] },
  { id: "household_size", kind: "number", aliases: ["household size", "household members", "no of members", "idadi ya watu", "taille du menage"] },
  { id: "age", kind: "number", aliases: ["age", "umri", "years"] },
  { id: "meter_reading", kind: "number", aliases: ["reading", "meter reading", "kwh", "m3", "usomaji wa mita", "index", "releve"] },
  { id: "meter_number", kind: "id", aliases: ["meter number", "meter no", "serial number", "serial no", "s n", "nambari ya mita", "numero de compteur"] },
  { id: "amount", kind: "number", aliases: ["amount", "total", "kiasi", "jumla", "montant", "ksh", "kes", "price", "bei", "prix"] },
  { id: "date", kind: "date", aliases: ["date", "tarehe", "le"] },
  { id: "facility", aliases: ["facility", "health facility", "clinic", "hospital", "kituo", "zahanati", "centre de sante", "etablissement"] },
  { id: "product", aliases: ["product", "item", "bidhaa", "produit", "description"] },
  { id: "batch_number", kind: "id", aliases: ["batch", "batch no", "lot", "lot no", "lot number"] },
];
