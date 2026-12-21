import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ReportedLauncher } from "../../app/(main)/_review/reported";
import { host } from "../dearbuild-ingress/delivery/reserved-host.fixture";

createRoot(document.querySelector("main")!).render(<StrictMode><ReportedLauncher host={host} /></StrictMode>);
