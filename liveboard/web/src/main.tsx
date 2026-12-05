import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Home } from "./pages/Home.tsx";
import { Teacher } from "./pages/Teacher.tsx";
import { Student } from "./pages/Student.tsx";
import { SummaryPage } from "./pages/SummaryPage.tsx";
import "./styles.css";

// Four routes, no router library needed.
function App() {
  const p = location.pathname;
  let m;
  if ((m = p.match(/^\/teach\/([\w-]+)$/))) return <Teacher id={m[1]} />;
  if ((m = p.match(/^\/s\/([\w-]+)$/))) return <Student id={m[1]} />;
  if ((m = p.match(/^\/summary\/([\w-]+)$/))) return <SummaryPage id={m[1]} />;
  return <Home />;
}
createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
