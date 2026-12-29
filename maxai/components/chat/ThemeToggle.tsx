import { Moon, Sun } from "lucide-react";

export default function ThemeToggle({ dark, toggle }: { dark: boolean; toggle: () => void }) {
  const Icon = dark ? Sun : Moon;
  return <button aria-label={dark ? "Use light mode" : "Use dark mode"} onClick={toggle}>
    <Icon size={20} />
  </button>;
}
