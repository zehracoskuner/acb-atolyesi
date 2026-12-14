import NotesWorkspace from "../components/NotesWorkspace";
import { useSearchParams } from "react-router-dom";
import "../styles/NotesPad.css";
export default function NotesPad() {
  const [params] = useSearchParams();
  return <NotesWorkspace requestedNote={params.get("note")} />;
}
