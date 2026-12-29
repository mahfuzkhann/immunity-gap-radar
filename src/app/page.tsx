import { scoreWards } from "@/lib/engine";
import Dashboard from "./Dashboard";

export default function Page() {
  return <Dashboard wards={scoreWards()} />; // computed once at build time
}