import React from "react";
import ReactDOM from "react-dom/client";

import PopupApp from "./app.tsx";

import "./style.css";

const root = document.querySelector("#root");

if (root !== null) {
  ReactDOM.createRoot(root).render(
    <React.StrictMode>
      <PopupApp />
    </React.StrictMode>
  );
}
