import { Clapperboard, Database, Smile } from "lucide-react";
import ToolCard from "./ToolCard";

const tools = [
  { icon: Database, label: "Explore your data", prompt: "Show me the latest database records." },
  { icon: Clapperboard, label: "Find a movie", prompt: "Recommend a movie for tonight." },
  { icon: Smile, label: "Tell me a dad joke", prompt: "Tell me a dad joke." },
];

export default function WelcomeScreen({ choose }: { choose: (prompt: string) => void }) {
  return (
    <div className="suggestions" role="group" aria-label="Suggestions">
      {tools.map(tool => (
        <ToolCard key={tool.label} icon={tool.icon} label={tool.label} onClick={() => choose(tool.prompt)} />
      ))}
    </div>
  );
}
