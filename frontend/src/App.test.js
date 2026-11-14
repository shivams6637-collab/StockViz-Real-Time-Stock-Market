import React from "react";
import { render, screen } from "@testing-library/react";
import App from "./App";

test("keeps authentication as the unauthenticated entry point", async () => {
  sessionStorage.clear();
  render(<App />);
  expect(await screen.findByRole("heading", { name: /welcome back/i })).toBeInTheDocument();
  expect(screen.getByLabelText(/email address/i)).toBeInTheDocument();
});
