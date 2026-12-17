import { createRoot } from "react-dom/client";
import { App } from "./app/App";
import { bootstrap } from "./app/bootstrap";
import "./app.css";
const root = document.getElementById("root")!;
bootstrap(() => createRoot(root).render(<App />)).catch((error) => {
  root.textContent = String(error);
});
