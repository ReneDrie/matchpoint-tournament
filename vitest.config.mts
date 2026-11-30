import { defineConfig } from "vitest/config";

// Frontend unit tests: hooks and timing logic, next to the components they test.
export default defineConfig({
  test: {
    environment: "jsdom",
    include: ["app/**/*.test.{ts,tsx}"],
    restoreMocks: true,
  },
});
