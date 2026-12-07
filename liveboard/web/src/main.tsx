import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Home } from "./pages/Home.tsx";
import { Teacher } from "./pages/Teacher.tsx";
import { Student } from "./pages/Student.tsx";
import { SummaryPage } from "./pages/SummaryPage.tsx";
import { Buddy } from "./pages/Buddy.tsx";
import { Admin } from "./pages/Admin.tsx";
import { Catalog, CourseOutline, Rehearse } from "./pages/Courses.tsx";
import "./styles.css";

// A handful of routes, no router library needed.
function App() {
  const p = location.pathname;
  let m;
  if ((m = p.match(/^\/teach\/([\w-]+)$/))) return <Teacher id={m[1]} />;
  if ((m = p.match(/^\/s\/([\w-]+)$/))) return <Student id={m[1]} />;
  if ((m = p.match(/^\/buddy\/([\w-]+)$/))) return <Buddy id={m[1]} />;
  if ((m = p.match(/^\/summary\/([\w-]+)$/))) return <SummaryPage id={m[1]} />;
  if (p === "/admin") return <Admin />;
  if (p === "/courses") return <Catalog />;
  if ((m = p.match(/^\/courses\/([\w-]+)$/))) return <CourseOutline id={m[1]} />;
  if ((m = p.match(/^\/courses\/([\w-]+)\/([\w-]+)$/))) return <Rehearse id={m[1]} lessonId={m[2]} />;
  return <Home />;
}
createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
