import React from "react";
import { render, screen } from "@testing-library/react";
import { FinancialNewsPage } from "./FeaturePages";
import { api } from "../services/Api";

jest.mock("../services/Api", () => ({
  api: {
    getStocks: jest.fn(),
    getNews: jest.fn(),
  },
}));

beforeEach(() => {
  api.getStocks.mockResolvedValue([]);
  api.getNews.mockResolvedValue({
    available: false,
    source: "Yahoo Finance",
    checked_at: "2026-01-01T10:00:00Z",
    items: [],
    message: "No news stories are currently available from the provider.",
  });
});

test("shows provider unavailability instead of fabricating financial headlines", async () => {
  render(<FinancialNewsPage />);
  expect(await screen.findByText(/no news stories are currently available/i)).toBeInTheDocument();
  expect(screen.getByText("Yahoo Finance")).toBeInTheDocument();
  expect(screen.queryByText(/market rally|stocks surge/i)).not.toBeInTheDocument();
});
