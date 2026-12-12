import { ChatMarkdown } from "@app/chat-ui/web";
import {
  Badge,
  BotAvatar,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Textarea,
  TooltipProvider,
} from "@app/ui-web";
import { Check, Send, X } from "lucide-react";
import { useState } from "react";
import {
  type ApprovalItem,
  type ChatMessage,
  decideStubApproval,
  getInitialApproval,
  getInitialEmployee,
  getInitialMessages,
} from "./api/stub";
import { streamChatMessage } from "./api/chat";

export function App() {
  const [employee] = useState(getInitialEmployee);
  const [messages, setMessages] = useState<ChatMessage[]>(getInitialMessages);
  const [approval, setApproval] = useState<ApprovalItem>(getInitialApproval);
  const [draft, setDraft] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);

  function appendDelta(messageId: string, delta: string) {
    setMessages((prev) =>
      prev.map((msg) => (msg.id === messageId ? { ...msg, body: msg.body + delta } : msg)),
    );
  }

  function setBody(messageId: string, body: string) {
    setMessages((prev) => prev.map((msg) => (msg.id === messageId ? { ...msg, body } : msg)));
  }

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || isStreaming) return;
    const now = () => new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      sender: "user",
      authorName: "You",
      timestamp: now(),
      body: trimmed,
    };
    const assistantMsg: ChatMessage = {
      id: `assistant-${Date.now()}`,
      sender: "assistant",
      authorName: employee.name,
      timestamp: now(),
      body: "",
    };
    const history = [...messages, userMsg];
    setMessages([...history, assistantMsg]);
    setDraft("");
    setIsStreaming(true);
    try {
      await streamChatMessage(history, {
        onDelta: (delta) => appendDelta(assistantMsg.id, delta),
        onError: (message) => setBody(assistantMsg.id, `**Error:** ${message}`),
      });
      setMessages((prev) => {
        // If the stream ended with no content at all, show a fallback line.
        const empty = prev.find((msg) => msg.id === assistantMsg.id && msg.body === "");
        return empty
          ? prev.map((msg) =>
              msg.id === assistantMsg.id
                ? { ...msg, body: "*(No response received.)*" }
                : msg,
            )
          : prev;
      });
    } catch {
      setBody(assistantMsg.id, "**Error:** Could not reach the server.");
    } finally {
      setIsStreaming(false);
    }
  }

  async function handleDecision(decision: "approved" | "rejected") {
    const updated = await decideStubApproval(approval, decision);
    setApproval(updated);
  }

  return (
    <TooltipProvider>
      <main className="mx-auto grid min-h-screen max-w-5xl gap-6 p-6 md:grid-cols-[320px_1fr]">
        <aside className="flex flex-col gap-6">
          {/* Employee Card */}
          <Card>
            <CardHeader>
              <div className="flex items-center gap-3">
                <BotAvatar
                  color={employee.color}
                  identity={employee.id}
                  status={employee.status}
                  size={40}
                />
                <div className="min-w-0 flex-1">
                  <CardTitle className="truncate">{employee.name}</CardTitle>
                  <CardDescription>{employee.role}</CardDescription>
                </div>
                <Badge variant="secondary">{employee.status}</Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-2 text-body-sm text-muted-foreground">
              <p>{employee.summary}</p>
              <p className="text-label text-faint-foreground">Model: {employee.model}</p>
            </CardContent>
          </Card>

          {/* Approval Card */}
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <CardTitle>{approval.title}</CardTitle>
                <Badge
                  variant={
                    approval.status === "approved"
                      ? "default"
                      : approval.status === "rejected"
                        ? "destructive"
                        : "outline"
                  }
                >
                  {approval.status}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="text-body-sm text-foreground">
              <p>{approval.message}</p>
            </CardContent>
            <CardFooter className="gap-2">
              <Button
                size="sm"
                disabled={approval.status !== "pending"}
                onClick={() => void handleDecision("approved")}
              >
                <Check className="mr-1.5 size-4" />
                Approve
              </Button>
              <Button
                size="sm"
                variant="destructive"
                disabled={approval.status !== "pending"}
                onClick={() => void handleDecision("rejected")}
              >
                <X className="mr-1.5 size-4" />
                Reject
              </Button>
            </CardFooter>
          </Card>
        </aside>

        {/* Chat Thread & Composer */}
        <Card className="flex flex-col">
          <CardHeader>
            <CardTitle>Chat with {employee.name}</CardTitle>
            <CardDescription>Live chat streamed through the FastAPI backend to Hermes</CardDescription>
          </CardHeader>
          <CardContent className="flex-1 space-y-4 overflow-y-auto">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={
                  msg.sender === "user"
                    ? "ml-auto max-w-[85%] rounded-xl bg-chat-user px-4 py-3 text-chat-user-foreground"
                    : "max-w-[90%] rounded-xl border border-border bg-card px-4 py-3 text-card-foreground"
                }
              >
                <div className="mb-1 flex items-center justify-between gap-4 text-label text-muted-foreground">
                  <span className="font-medium text-foreground">{msg.authorName}</span>
                  <span>{msg.timestamp}</span>
                </div>
                <div className="text-body-sm">
                  <ChatMarkdown>{msg.body || (isStreaming ? "…" : "")}</ChatMarkdown>
                </div>
              </div>
            ))}
          </CardContent>
          <CardFooter>
            <form onSubmit={(e) => void handleSend(e)} className="flex w-full gap-2">
              <Textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Write a message..."
                rows={2}
                className="min-h-[44px] flex-1 resize-none"
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void handleSend(e);
                  }
                }}
              />
              <Button type="submit" disabled={!draft.trim() || isStreaming}>
                <Send className="mr-1.5 size-4" />
                {isStreaming ? "Sending…" : "Send"}
              </Button>
            </form>
          </CardFooter>
        </Card>
      </main>
    </TooltipProvider>
  );
}

