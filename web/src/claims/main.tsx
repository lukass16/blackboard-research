import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../theme.css";
import "../viewers/viewers.css";
import { Chat } from "./Chat";
import "./claims.css";

// The published front door is the chat. The paper opens beside it.
const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <Chat />
    </StrictMode>,
  );
}
