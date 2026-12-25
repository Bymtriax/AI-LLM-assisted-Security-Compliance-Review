const API_URL = "http://127.0.0.1:8000/api/chat";

export class ChatClient {
  #messages = [];

  constructor({ fetchImpl = globalThis.fetch.bind(globalThis), apiUrl = API_URL } = {}) {
    this.fetchImpl = fetchImpl;
    this.apiUrl = apiUrl;
  }

  get messages() {
    return this.#messages.map((message) => ({ ...message }));
  }

  async send(content) {
    const text = content.trim();
    if (!text) {
      throw new Error("Please enter a message.");
    }

    const userMessage = { role: "user", content: text };
    const response = await this.fetchImpl(this.apiUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: [...this.#messages, userMessage] }),
    });

    if (!response.ok) {
      throw new Error(`Request failed (HTTP ${response.status}).`);
    }

    let body;
    try {
      body = await response.json();
    } catch {
      throw new Error("Server response is not valid JSON.");
    }

    const replies = body?.messages;
    if (
      !Array.isArray(replies) ||
      replies.length === 0 ||
      replies.at(-1)?.role !== "assistant" ||
      !replies.every(
        (message) =>
          (message.role === "assistant" || message.role === "system") &&
          typeof message.content === "string" &&
          message.content.trim()
      )
    ) {
      throw new Error("Server returned an invalid message format.");
    }

    this.#messages.push(userMessage, ...replies);
    return replies;
  }
}
