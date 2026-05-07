export type LLMNudgeMode = "steer" | "goal_replace";

export interface LLMNudgeInput {
  message: string;
  mode?: LLMNudgeMode;
  goal?: string;
}
