import express, { type Express } from "express";
import cors from "cors";
import { clerkMiddleware } from "@clerk/express";
import { publishableKeyFromHost } from "@clerk/shared/keys";
import { CLERK_PROXY_PATH, clerkProxyMiddleware, getClerkProxyHost } from "./middlewares/clerkProxyMiddleware";
import pinoHttp from "pino-http";
import { serveWebApp } from "./lib/webApp";
import router from "./routes";
import { logger } from "./lib/logger";

const app: Express = express();

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
// Replit serves the web app separately. Elsewhere, set STATIC_DIR to the built
// web app so this one server answers both the pages and the API.
if (process.env.STATIC_DIR) serveWebApp(app, process.env.STATIC_DIR);
app.use(CLERK_PROXY_PATH, clerkProxyMiddleware());
app.use(cors({ credentials: true, origin: true }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(
  clerkMiddleware((req) => ({
    // Replit's managed Clerk picks the key from the hostname. With your own
    // Clerk application (CLERK_STATIC_KEY=true), use the configured key as is.
    publishableKey: process.env.CLERK_STATIC_KEY === "true"
      ? process.env.CLERK_PUBLISHABLE_KEY
      : publishableKeyFromHost(
          getClerkProxyHost(req) ?? "",
          process.env.CLERK_PUBLISHABLE_KEY,
        ),
  })),
);

app.use("/api", router);

export default app;
