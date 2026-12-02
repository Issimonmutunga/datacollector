/**
 * Provision an org and print its API key (shown once).
 *   npm run create-org -w server -- "Acme Health" --scan --allowance 500 --overage 2000 --days 365
 */
import { Store } from "../src/store";

const args = process.argv.slice(2);
const name = args.find((a) => !a.startsWith("--")) ?? "Demo Org";
const flag = (f: string) => args.includes(f);
const num = (f: string, d: number) => {
  const i = args.indexOf(f);
  return i >= 0 ? Number(args[i + 1]) : d;
};

const store = new Store();
const { org, apiKey } = store.createOrg({
  name,
  scanEnabled: flag("--scan"),
  licensedUntil: Math.floor(Date.now() / 1000) + num("--days", 30) * 86400,
  monthlyAllowance: num("--allowance", 500),
  overageLimit: num("--overage", 1000),
});
console.log(JSON.stringify({ org, apiKey }, null, 2));
store.close();
