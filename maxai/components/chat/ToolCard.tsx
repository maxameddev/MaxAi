import type { LucideIcon } from "lucide-react";

type Props = { label: string; icon: LucideIcon; onClick: () => void };

export default function ToolCard({ label, icon: Icon, onClick }: Props) {
  return <button onClick={onClick}><Icon size={18} />{label}</button>;
}
