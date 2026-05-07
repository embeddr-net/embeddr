import type { EmbeddrAPI } from "@embeddr/react-ui/types";

export async function pollExecution(
  id: string,
  api: EmbeddrAPI,
  setHistory: React.Dispatch<React.SetStateAction<any[]>>,
  setIsLoading: React.Dispatch<React.SetStateAction<boolean>>,
  setChatId: React.Dispatch<React.SetStateAction<string | null>>,
  setExecutionStatus?: React.Dispatch<React.SetStateAction<string>>,
) {
  const pollInterval = 1000;
  const maxAttempts = 120; // 120 seconds timeout for long agent tasks

  for (let i = 0; i < maxAttempts; i++) {
    try {
      await new Promise((r) => setTimeout(r, pollInterval));

      let job: any = null;
      try {
        job = await api.executions.get(id);
      } catch {
        try {
          const list = await api.executions.list({ limit: 50, offset: 0 });
          job = list.find((j: any) => j.id === id);
        } catch {
          job = null;
        }
      }

      if (job) {
        if (setExecutionStatus) {
          const statusMsg = job.message || job.progress_message || "";
          if (statusMsg) setExecutionStatus(statusMsg);
        }
        // Check for progress message containing chat_id
        if (
          job.progress_message &&
          job.progress_message.startsWith("chat_id:")
        ) {
          const cid = job.progress_message.split(":")[1];
          setChatId(cid);
        }

        if (job.status === "completed") {
          // Found it!
          const resultText =
            job.outputs?.response_text || JSON.stringify(job.outputs);

          if (job.outputs?.chat_id) {
            setChatId(job.outputs.chat_id);
          }

          setHistory((prev) => {
            // Replace the loading message
            const newHist = prev.map((msg) => {
              if (msg.id === id) {
                return {
                  ...msg,
                  content: resultText,
                  isLoading: false,
                  meta: job,
                };
              }
              return msg;
            });
            return newHist;
          });
          setIsLoading(false);
          return;
        }

        if (job.status === "failed") {
          setHistory((prev) =>
            prev.map((msg) => {
              if (msg.id === id) {
                return {
                  ...msg,
                  role: "error",
                  content: `Failed: ${job.error || "Unknown error"}`,
                  isLoading: false,
                };
              }
              return msg;
            }),
          );
          setIsLoading(false);
          return;
        }
      }
    } catch (e) {
      console.error("Polling error", e);
    }
  }

  setIsLoading(false);
  setHistory((prev) => [
    { role: "error", content: "Timeout waiting for response." },
    ...prev,
  ]);
}
