import type { UIMessage } from "ai";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import JokeCard from "../jokes/JokeCard";
import type { JokeResult } from "../../lib/validation/jokeSchema";
import MovieResults from "../movies/MovieResults";
import type { MovieResult } from "../../lib/validation/movieSchema";
import DatabaseResults from "../database/DatabaseResults";
import type { runDatabaseTool } from "../../lib/tools/databaseTool";

type Output = Awaited<ReturnType<typeof runDatabaseTool>>;

export default function ChatMessage({ message, pending }: { message: UIMessage; pending?: boolean }) {
  if (message.role === "user") {
    return <p className="bubble">{message.parts.map(part => part.type === "text" ? part.text : "").join("")}</p>;
  }

  return (
    <article className="answer" aria-label="MaxAI">
      {message.parts.map((part, index) => {
        if (part.type === "tool-joke") {
          return <JokeCard key={part.toolCallId} pending={pending}
            failed={part.state === "output-error" || part.state === "output-denied"}
            result={part.state === "output-available" ? part.output as JokeResult : undefined} />;
        }
        if (part.type === "tool-movie") {
          return <MovieResults key={part.toolCallId} pending={pending}
            failed={part.state === "output-error" || part.state === "output-denied"}
            result={part.state === "output-available" ? part.output as MovieResult : undefined} />;
        }
        if (part.type === "tool-database") {
          return <DatabaseResults key={part.toolCallId} pending={pending}
            failed={part.state === "output-error" || part.state === "output-denied"}
            result={part.state === "output-available" ? part.output as Output : undefined} />;
        }
        if (part.type !== "text") return null;
        return (
          <Markdown key={index} skipHtml remarkPlugins={[remarkGfm]} components={{
            img: ({ alt }) => <span>{alt}</span>,
          }}>{part.text}</Markdown>
        );
      })}
    </article>
  );
}


