import { Link } from "react-router-dom";
import { EmptyState } from "../components/ui/Misc";

export default function NotFound() {
  return (
    <section className="glass panel-pad mx-auto mt-10 max-w-[520px]">
      <EmptyState
        art="cloud"
        title="This page drifted away"
        body="The link may be old, or the page was moved."
        action={
          <Link to="/" className="btn btn-primary">
            Go to Home
          </Link>
        }
      />
    </section>
  );
}
