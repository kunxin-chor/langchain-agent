require("dotenv").config();

const express = require("express");
const cors = require("cors");
const createLLM = require("./LangChain");
const { SystemMessage, HumanMessage } = require('@langchain/core/messages')
const z = require('zod');

const app = express();
app.use(express.json());
app.use(cors());

const llm = createLLM(
  process.env.GEMINI_MODEL || "gemini-2.5-flash", process.env.GOOGLE_API_KEY
)

app.post("/chat", async (req, res) => {
  const message = req.body.message;

  if (!message) {
    return res.status(400).json({ error: "message is required" });
  }

  const response = await llm.invoke(message);  
  res.json({ reply: response.content });
});

app.post("/get-recipe", async function (req, res) {
  const recipeSchema = z.object({
    title: z.string().describe("The title of the recipe"),
    ingredients: z.array(
      z.object({
        name: z.string().describe("Name of the ingredient"),
        amount: z.number().describe("The amount"),
        measurement: z.string().describe("The unit of measurement: teaspoon, tablespoon, ml etc. For weights and liqud measurements, use metric units")
      })
    ).describe("An array of ingredients"),
    cuisine: z.string().describe("The type of cuisine"),
    steps: z.array(z.string().describe("Each step of the recipe"))
  });

  // system prompt
  const stucturedLLM = llm.withStructuredOutput(recipeSchema);
  const response = await stucturedLLM.invoke([
    new SystemMessage("You are a recipe parser. Format the provided recipe as a JSON object"),
    new HumanMessage("Original recipe: " + req.body.message)
  ]);

  res.json(
    { reply: response }
  )



})

app.listen(process.env.PORT || 3000, () => {
  console.log("Server is running");
});