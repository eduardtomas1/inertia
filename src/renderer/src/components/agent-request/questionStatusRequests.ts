import { createContext } from "react";

const NO_STATUS_QUESTIONS: ReadonlySet<string> = new Set();

export const QuestionStatusContext = createContext<ReadonlySet<string>>(NO_STATUS_QUESTIONS);
