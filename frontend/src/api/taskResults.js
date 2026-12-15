// src/api/taskResults.js
import { fetchWithTimeout } from "./fetchWithTimeout";
import { participantTokenHeader } from "./participantToken";

const API_BASE = import.meta.env.VITE_API_BASE;

export async function saveTaskResult(data) {
  const res = await fetchWithTimeout(`${API_BASE}/task-results/save`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...participantTokenHeader() },
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error("Failed to save task result");
  return res.json();
}