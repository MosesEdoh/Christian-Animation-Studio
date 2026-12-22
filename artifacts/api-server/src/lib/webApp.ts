import express, { type Express } from "express";
import { resolve } from "node:path";

/** Serve the built web app, falling back to index.html for in-app routes. */
export function serveWebApp(app: Express, directory: string): void {
  const root = resolve(directory);
  app.use(express.static(root));
  app.use((req, res, next) => {
    const isPage = (req.method === "GET" || req.method === "HEAD")
      && req.path !== "/api" && !req.path.startsWith("/api/")
      && req.accepts("html");
    if (!isPage) return next();
    res.sendFile("index.html", { root }, error => { if (error) next(error); });
  });
}
