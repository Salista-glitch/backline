import app from "../app.js";

const port = Number(process.env.PORT ?? 3000);

app.listen(port, "127.0.0.1", () => {
  console.log(`Backline is ready at http://127.0.0.1:${port}`);
});
