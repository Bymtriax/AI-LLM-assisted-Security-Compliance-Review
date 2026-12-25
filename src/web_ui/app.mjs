import { ChatClient } from "./chat_client.mjs";

const rootEl = document.documentElement;
const mainStage = document.querySelector("#main-stage");
const sidebar = document.querySelector("#sidebar");
const sidebarToggle = document.querySelector("#sidebar-toggle");
const mobileMenuBtn = document.querySelector("#mobile-menu-btn");
const newChatBtn = document.querySelector("#new-chat-btn");
const themeToggle = document.querySelector("#theme-toggle");
const sessionList = document.querySelector("#session-list");

const conversation = document.querySelector("#conversation");
const emptyState = document.querySelector("#empty-state");
const form = document.querySelector("#chat-form");
const input = document.querySelector("#message-input");
const button = document.querySelector("#send-button");
const uploadPlaceholderBtn = document.querySelector("#upload-placeholder-btn");
const errorText = document.querySelector("#error");

const labels = {
  user: "You",
  assistant: "Compliance Assistant",
  system: "Regulation Retrieval (S17 / G3)",
};

let sending = false;

/* ==========================================================================
   Safe Lightweight Markdown Renderer (Zero Dependencies, Backtick-Safe)
   ========================================================================== */

function escapeHtml(text) {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatInlineMarkdown(escapedLine) {
  return escapedLine
    .replace(/\x60([^\x60]+)\x60/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/__([^_]+)__/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>");
}

function renderMarkdown(rawText) {
  const escaped = escapeHtml(rawText).replace(/\r\n/g, "\n");
  const codeBlocks = [];

  const withPlaceholders = escaped.replace(
    /\x60{3}([a-zA-Z0-9_-]*)\n([\s\S]*?)\x60{3}/g,
    (_, lang, code) => {
      const idx = codeBlocks.length;
      const langAttr = lang ? ` data-lang="${lang}"` : "";
      codeBlocks.push(`<pre class="md-pre"${langAttr}><code>${code}</code></pre>`);
      return `@@CODEBLOCK_${idx}@@`;
    }
  );

  const lines = withPlaceholders.split("\n");
  const htmlParts = [];
  let inUl = false;
  let inOl = false;

  const closeLists = () => {
    if (inUl) {
      htmlParts.push("</ul>");
      inUl = false;
    }
    if (inOl) {
      htmlParts.push("</ol>");
      inOl = false;
    }
  };

  for (const line of lines) {
    const trimmed = line.trim();

    if (/^@@CODEBLOCK_(\d+)@@$/.test(trimmed)) {
      closeLists();
      const idx = Number(trimmed.match(/^@@CODEBLOCK_(\d+)@@$/)[1]);
      htmlParts.push(codeBlocks[idx]);
      continue;
    }

    if (!trimmed) {
      closeLists();
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      closeLists();
      const level = headingMatch[1].length + 1;
      htmlParts.push(
        `<h${level} class="md-heading">${formatInlineMarkdown(headingMatch[2])}</h${level}>`
      );
      continue;
    }

    const quoteMatch = trimmed.match(/^&gt;\s?(.*)$/);
    if (quoteMatch) {
      closeLists();
      htmlParts.push(
        `<blockquote class="md-quote">${formatInlineMarkdown(quoteMatch[1])}</blockquote>`
      );
      continue;
    }

    const ulMatch = trimmed.match(/^(?:[-*•])\s+(.+)$/);
    if (ulMatch) {
      if (inOl) {
        htmlParts.push("</ol>");
        inOl = false;
      }
      if (!inUl) {
        htmlParts.push('<ul class="md-list">');
        inUl = true;
      }
      htmlParts.push(`<li>${formatInlineMarkdown(ulMatch[1])}</li>`);
      continue;
    }

    const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
    if (olMatch) {
      if (inUl) {
        htmlParts.push("</ul>");
        inUl = false;
      }
      if (!inOl) {
        htmlParts.push('<ol class="md-list">');
        inOl = true;
      }
      htmlParts.push(`<li>${formatInlineMarkdown(olMatch[1])}</li>`);
      continue;
    }

    closeLists();
    htmlParts.push(`<p class="md-paragraph">${formatInlineMarkdown(trimmed)}</p>`);
  }

  closeLists();
  return htmlParts.join("");
}

/* ==========================================================================
   Clipboard Copy Helper
   ========================================================================== */

async function copyTextToClipboard(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const temp = document.createElement("textarea");
  temp.value = text;
  temp.style.position = "fixed";
  temp.style.opacity = "0";
  document.body.append(temp);
  temp.select();
  document.execCommand("copy");
  temp.remove();
}

/* ==========================================================================
   Home State vs. Active Chat Layout Toggle
   ========================================================================== */

function updateHomeLayout() {
  const hasMessages = conversation.querySelector(".message") !== null;
  emptyState.hidden = hasMessages;
  mainStage?.classList.toggle("is-home", !hasMessages);
}

/* ==========================================================================
   Multi-Session Management (Pin, Rename, Delete, Switch)
   ========================================================================== */

let sessions = [];
let activeSessionId = null;
let openMenuSessionId = null;
let renamingSessionId = null;

function createSessionObject(firstPromptText = "New chat") {
  const cleanTitle =
    firstPromptText.length > 28
      ? `${firstPromptText.slice(0, 28)}…`
      : firstPromptText;
  return {
    id: `session-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title: cleanTitle,
    pinned: false,
    client: new ChatClient(),
  };
}

function getActiveSession() {
  return sessions.find((s) => s.id === activeSessionId) || null;
}

function getSortedSessions() {
  return [
    ...sessions.filter((s) => s.pinned),
    ...sessions.filter((s) => !s.pinned),
  ];
}

/* ==========================================================================
   Theme Management (Light / Dark Mode with Persistence)
   ========================================================================== */

function getInitialTheme() {
  try {
    const saved = localStorage.getItem("fyp-theme");
    if (saved === "dark" || saved === "light") return saved;
  } catch {
    // Ignore storage errors in restricted environments
  }
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

function applyTheme(theme) {
  rootEl.setAttribute("data-theme", theme);
  try {
    localStorage.setItem("fyp-theme", theme);
  } catch {
    // Ignore storage errors
  }
}

applyTheme(getInitialTheme());

themeToggle?.addEventListener("click", () => {
  const current = rootEl.getAttribute("data-theme") === "dark" ? "dark" : "light";
  applyTheme(current === "dark" ? "light" : "dark");
});

/* ==========================================================================
   Sidebar & Session List Controls (with Three-Dots Menu)
   ========================================================================== */

sidebarToggle?.addEventListener("click", () => {
  sidebar?.classList.toggle("collapsed");
  sidebar?.classList.remove("mobile-open");
  closeAllSessionMenus();
});

mobileMenuBtn?.addEventListener("click", () => {
  sidebar?.classList.toggle("mobile-open");
});

function closeAllSessionMenus() {
  if (openMenuSessionId !== null) {
    openMenuSessionId = null;
    renderSessionList();
  }
}

document.addEventListener("click", (event) => {
  if (
    openMenuSessionId &&
    !event.target.closest(".session-menu") &&
    !event.target.closest(".session-item__options-btn")
  ) {
    closeAllSessionMenus();
  }
});

function renderSessionList() {
  if (!sessionList) return;
  sessionList.innerHTML = "";

  const sorted = getSortedSessions();
  if (sorted.length === 0) {
    const emptyItem = document.createElement("li");
    emptyItem.className = "session-empty sidebar__text";
    emptyItem.textContent = "No conversations yet";
    sessionList.append(emptyItem);
    return;
  }

  for (const session of sorted) {
    const isActive = session.id === activeSessionId;
    const isMenuOpen = session.id === openMenuSessionId;
    const isRenaming = session.id === renamingSessionId;

    const li = document.createElement("li");
    li.className = [
      "session-item",
      isActive ? "active" : "",
      isMenuOpen ? "menu-open" : "",
    ]
      .filter(Boolean)
      .join(" ");
    li.title = session.title;

    const mainDiv = document.createElement("div");
    mainDiv.className = "session-item__main";

    const iconSpan = document.createElement("span");
    iconSpan.className = "session-item__icon";
    iconSpan.setAttribute("aria-hidden", "true");
    iconSpan.textContent = session.pinned ? "📌" : "💬";
    mainDiv.append(iconSpan);

    if (isRenaming) {
      const renameInput = document.createElement("input");
      renameInput.type = "text";
      renameInput.className = "session-item__rename-input sidebar__text";
      renameInput.value = session.title;
      renameInput.setAttribute("aria-label", "Rename conversation");

      const commitRename = () => {
        const nextTitle = renameInput.value.trim();
        if (nextTitle) {
          session.title = nextTitle;
        }
        renamingSessionId = null;
        renderSessionList();
      };

      renameInput.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Enter") {
          e.preventDefault();
          commitRename();
        } else if (e.key === "Escape") {
          renamingSessionId = null;
          renderSessionList();
        }
      });

      renameInput.addEventListener("click", (e) => e.stopPropagation());
      renameInput.addEventListener("blur", commitRename);

      mainDiv.append(renameInput);
      setTimeout(() => {
        renameInput.focus();
        renameInput.select();
      }, 0);
    } else {
      const titleSpan = document.createElement("span");
      titleSpan.className = "session-item__title sidebar__text";
      titleSpan.textContent = session.title;
      mainDiv.append(titleSpan);
    }

    li.addEventListener("click", () => {
      if (sending || isRenaming) return;
      if (activeSessionId !== session.id) {
        activeSessionId = session.id;
        openMenuSessionId = null;
        renderConversationForActiveSession();
        renderSessionList();
      }
    });

    const optionsBtn = document.createElement("button");
    optionsBtn.type = "button";
    optionsBtn.className = "session-item__options-btn";
    optionsBtn.setAttribute("aria-label", "Conversation options");
    optionsBtn.title = "More options";
    optionsBtn.innerHTML = `
      <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <circle cx="12" cy="5" r="2"></circle>
        <circle cx="12" cy="12" r="2"></circle>
        <circle cx="12" cy="19" r="2"></circle>
      </svg>
    `;

    optionsBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      openMenuSessionId = openMenuSessionId === session.id ? null : session.id;
      renderSessionList();
    });

    const menu = document.createElement("div");
    menu.className = "session-menu";
    menu.hidden = !isMenuOpen;
    menu.setAttribute("role", "menu");

    const pinBtn = document.createElement("button");
    pinBtn.type = "button";
    pinBtn.className = "session-menu__btn";
    pinBtn.setAttribute("role", "menuitem");
    pinBtn.innerHTML = `
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <line x1="12" y1="17" x2="12" y2="22"></line>
        <path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z"></path>
      </svg>
      <span>${session.pinned ? "Unpin" : "Pin"}</span>
    `;
    pinBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      session.pinned = !session.pinned;
      openMenuSessionId = null;
      renderSessionList();
    });

    const renameBtn = document.createElement("button");
    renameBtn.type = "button";
    renameBtn.className = "session-menu__btn";
    renameBtn.setAttribute("role", "menuitem");
    renameBtn.innerHTML = `
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12 20h9"></path>
        <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path>
      </svg>
      <span>Rename</span>
    `;
    renameBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      openMenuSessionId = null;
      renamingSessionId = session.id;
      renderSessionList();
    });

    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "session-menu__btn session-menu__btn--danger";
    deleteBtn.setAttribute("role", "menuitem");
    deleteBtn.innerHTML = `
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <polyline points="3 6 5 6 21 6"></polyline>
        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
      </svg>
      <span>Delete</span>
    `;
    deleteBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      sessions = sessions.filter((s) => s.id !== session.id);
      openMenuSessionId = null;

      if (activeSessionId === session.id) {
        const remaining = getSortedSessions();
        activeSessionId = remaining.length > 0 ? remaining[0].id : null;
        renderConversationForActiveSession();
      }
      renderSessionList();
    });

    menu.append(pinBtn, renameBtn, deleteBtn);
    li.append(mainDiv, optionsBtn, menu);
    sessionList.append(li);
  }
}

function clearRenderedMessages() {
  const renderedMessages = conversation.querySelectorAll(
    ".message, .thinking-indicator"
  );
  for (const node of renderedMessages) {
    node.remove();
  }
}

function renderConversationForActiveSession() {
  errorText.textContent = "";
  clearRenderedMessages();

  const active = getActiveSession();
  if (!active || active.client.messages.length === 0) {
    updateHomeLayout();
    return;
  }

  for (const message of active.client.messages) {
    showMessage(message);
  }
  updateHomeLayout();
}

function startNewChat() {
  if (sending) return;
  activeSessionId = null;
  openMenuSessionId = null;
  renamingSessionId = null;
  errorText.textContent = "";
  clearRenderedMessages();
  updateHomeLayout();
  input.value = "";
  autoResizeTextarea();
  renderSessionList();
  input.focus();
}

newChatBtn?.addEventListener("click", startNewChat);

uploadPlaceholderBtn?.addEventListener("click", () => {
  errorText.textContent =
    "Note: Document upload review (POST /api/files) is not connected yet. Please type your regulation question or paste your policy clause directly.";
});

// Initial render
renderSessionList();
updateHomeLayout();

/* ==========================================================================
   Textarea Auto-Resize (Resize-Safe without Scrollbar Arrows)
   ========================================================================== */

function autoResizeTextarea() {
  if (!input) return;
  input.style.height = "auto";
  input.style.height = `${Math.min(input.scrollHeight, 180)}px`;
}

input?.addEventListener("input", autoResizeTextarea);
window.addEventListener("resize", autoResizeTextarea);

/* ==========================================================================
   Message Rendering (Markdown + Copy Button + Collapsible RAG Evidence)
   ========================================================================== */

function parseRetrievalSummary(content) {
  const firstLine = content.split("\n")[0] || "";
  if (firstLine.startsWith("Regulation search:")) {
    const query = firstLine.replace("Regulation search:", "").trim();
    return query ? `Retrieved regulations for: "${query}"` : labels.system;
  }
  return labels.system;
}

function createCopyButton(rawText) {
  const copyBtn = document.createElement("button");
  copyBtn.type = "button";
  copyBtn.className = "copy-btn";
  copyBtn.setAttribute("aria-label", "Copy response");
  copyBtn.title = "Copy response";

  const defaultMarkup = `
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
    </svg>
    <span>Copy</span>
  `;

  const copiedMarkup = `
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <polyline points="20 6 9 17 4 12"></polyline>
    </svg>
    <span>Copied</span>
  `;

  copyBtn.innerHTML = defaultMarkup;

  let resetTimer = null;
  copyBtn.addEventListener("click", async () => {
    try {
      await copyTextToClipboard(rawText);
      copyBtn.classList.add("copied");
      copyBtn.innerHTML = copiedMarkup;
      clearTimeout(resetTimer);
      resetTimer = setTimeout(() => {
        copyBtn.classList.remove("copied");
        copyBtn.innerHTML = defaultMarkup;
      }, 2000);
    } catch {
      errorText.textContent = "Could not copy text to clipboard.";
    }
  });

  return copyBtn;
}

function showMessage(message) {
  const article = document.createElement("article");
  article.className = `message message--${message.role}`;

  if (message.role === "system") {
    const details = document.createElement("details");
    details.className = "retrieval-card";

    const summary = document.createElement("summary");
    const summaryLeft = document.createElement("div");
    summaryLeft.className = "retrieval-summary-left";

    const badge = document.createElement("span");
    badge.className = "retrieval-badge";
    badge.textContent = "RAG Evidence";

    const label = document.createElement("span");
    label.className = "message__label";
    label.style.margin = "0";
    label.textContent = parseRetrievalSummary(message.content);

    summaryLeft.append(badge, label);

    const chevron = document.createElement("span");
    chevron.className = "retrieval-chevron";
    chevron.textContent = "▼ View passages";

    summary.append(summaryLeft, chevron);

    const content = document.createElement("p");
    content.className = "message__content";
    content.textContent = message.content;

    details.append(summary, content);
    article.append(details);
  } else if (message.role === "assistant") {
    const avatar = document.createElement("div");
    avatar.className = "message__avatar";
    avatar.setAttribute("aria-hidden", "true");
    const sparkle = document.createElement("span");
    sparkle.textContent = "✦";
    avatar.append(sparkle);

    const body = document.createElement("div");
    body.className = "message__body";

    const label = document.createElement("p");
    label.className = "message__label";
    label.textContent = labels.assistant;

    const content = document.createElement("div");
    content.className = "message__content message__content--markdown";
    content.innerHTML = renderMarkdown(message.content);

    const actions = document.createElement("div");
    actions.className = "message__actions";
    actions.append(createCopyButton(message.content));

    body.append(label, content, actions);
    article.append(avatar, body);
  } else {
    const header = document.createElement("div");
    header.className = "message__header";

    const label = document.createElement("p");
    label.className = "message__label";
    label.textContent = labels.user;
    header.append(label);

    const content = document.createElement("p");
    content.className = "message__content";
    content.textContent = message.content;

    article.append(header, content);
  }

  conversation.append(article);
  updateHomeLayout();
  conversation.scrollTop = conversation.scrollHeight;
  return article;
}

function showThinkingIndicator() {
  const wrapper = document.createElement("div");
  wrapper.className = "thinking-indicator";
  wrapper.setAttribute("role", "status");
  wrapper.innerHTML = `
    <div class="message__avatar" aria-hidden="true"><span>✦</span></div>
    <span>Analyzing and retrieving regulations</span>
    <span class="thinking-dots" aria-hidden="true">
      <span></span><span></span><span></span>
    </span>
  `;
  conversation.append(wrapper);
  conversation.scrollTop = conversation.scrollHeight;
  return wrapper;
}

/* ==========================================================================
   Form Submission & Keyboard Shortcuts
   ========================================================================== */

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (sending) return;

  const text = input.value.trim();
  if (!text) return;

  sending = true;
  errorText.textContent = "";

  let session = getActiveSession();
  let createdNewSession = false;
  if (!session) {
    session = createSessionObject(text);
    sessions.unshift(session);
    activeSessionId = session.id;
    createdNewSession = true;
    renderSessionList();
  }

  const pendingMessage = showMessage({ role: "user", content: text });
  const thinkingNode = showThinkingIndicator();

  input.value = "";
  autoResizeTextarea();
  input.disabled = true;
  button.disabled = true;

  try {
    const replies = await session.client.send(text);
    thinkingNode.remove();
    for (const reply of replies) {
      showMessage(reply);
    }
  } catch (error) {
    thinkingNode.remove();
    pendingMessage.remove();
    if (createdNewSession && session.client.messages.length === 0) {
      sessions = sessions.filter((s) => s.id !== session.id);
      activeSessionId = null;
      renderSessionList();
    }
    updateHomeLayout();
    input.value = text;
    autoResizeTextarea();
    errorText.textContent = error.message || "Failed to send message. Please try again.";
  } finally {
    sending = false;
    input.disabled = false;
    button.disabled = false;
    input.focus();
  }
});

input.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    form.requestSubmit();
  }
});
