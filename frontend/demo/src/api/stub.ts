// Standalone stub API module — returns fake in-memory data with zero network calls.

export interface Employee {
  id: string;
  name: string;
  role: string;
  model: string;
  color: string;
  status: "idle" | "running" | "waiting";
  summary: string;
}

export interface ChatMessage {
  id: string;
  sender: "user" | "assistant";
  authorName: string;
  timestamp: string;
  body: string;
}

export interface ApprovalItem {
  id: string;
  title: string;
  message: string;
  status: "pending" | "approved" | "rejected";
}

export function getInitialEmployee(): Employee {
  return {
    id: "emp-maya",
    name: "Maya Chen",
    role: "Operations Analyst",
    model: "Local Stub Model",
    color: "#2A92FE",
    status: "waiting",
    summary: "Monitors supplier invoices, flags anomalies, and drafts weekly reconciliation reports.",
  };
}

export function getInitialMessages(): ChatMessage[] {
  return [
    {
      id: "msg-1",
      sender: "assistant",
      authorName: "Maya Chen",
      timestamp: "09:14",
      body: [
        "### Weekly Invoice Reconciliation",
        "",
        "I reviewed **14 incoming invoices** and found one item requiring confirmation:",
        "",
        "- **Vendor**: Northwind Logistics",
        "- **Amount**: `$1,420.00` (expected `$1,200.00`)",
        "- **Reference**: [PO-4082](https://example.com/po-4082)",
        "",
        "```json",
        '{ "po": "PO-4082", "delta": 220, "currency": "USD" }',
        "```",
      ].join("\n"),
    },
    {
      id: "msg-2",
      sender: "user",
      authorName: "You",
      timestamp: "09:15",
      body: "Got it — queue the payment release for my approval.",
    },
  ];
}

export function getInitialApproval(): ApprovalItem {
  return {
    id: "apr-4082",
    title: "Approve vendor payment release",
    message:
      "Release $1,420.00 to Northwind Logistics for PO-4082 (+$220.00 freight surcharge included).",
    status: "pending",
  };
}

export function sendStubMessage(text: string): Promise<ChatMessage> {
  return Promise.resolve({
    id: `msg-${Date.now()}`,
    sender: "assistant",
    authorName: "Maya Chen",
    timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    body: `Received: **${text.trim()}**\n\n*(Offline stub reply — no backend connected.)*`,
  });
}

export function decideStubApproval(
  item: ApprovalItem,
  decision: "approved" | "rejected",
): Promise<ApprovalItem> {
  return Promise.resolve({ ...item, status: decision });
}

