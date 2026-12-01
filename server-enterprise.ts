import { enterpriseApp } from "./api/enterprise/_app.js";

const port = Number(process.env.PORT ?? 10000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be an integer from 1 through 65535.");
}

enterpriseApp.listen(port, "0.0.0.0", () => {
  console.log(`enterprise runtime listening on ${port}`);
});
