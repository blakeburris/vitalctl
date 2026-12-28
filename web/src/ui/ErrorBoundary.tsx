import { Component, type ErrorInfo, type ReactNode } from "react";
import { RotateCw } from "lucide-react";
import { controlIcon } from "./iconProps";

interface State {
  error: Error | null;
}

export default class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("vitalctl UI error", error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <section className="card empty-state" role="alert">
          <h1>Something went wrong</h1>
          <p className="muted section-lead">{this.state.error.message || "Unexpected rendering error."}</p>
          <button
            type="button"
            className="btn primary"
            onClick={() => {
              this.setState({ error: null });
              window.location.reload();
            }}
          >
            <RotateCw {...controlIcon} />
            Reload dashboard
          </button>
        </section>
      );
    }
    return this.props.children;
  }
}
