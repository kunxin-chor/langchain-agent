const { ChatGoogle } = require("@langchain/google");

function createLLM(model, apiKey) {
    const llm = new ChatGoogle({
        model: model,
        apiKey: apiKey,
    });
    return llm;
}

module.exports = createLLM;