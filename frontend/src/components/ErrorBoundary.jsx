import { Component } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";
class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, errorMessage: "" };
  }
  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      errorMessage: error.message || "An unexpected application error occurred."
    };
  }
  componentDidCatch(error, errorInfo) {
    console.error("Application ErrorBoundary caught error:", error, errorInfo);
  }
  render() {
    if (this.state.hasError) {
      let friendlyMessage = this.state.errorMessage;
      try {
        const parsed = JSON.parse(this.state.errorMessage);
        if (parsed && typeof parsed === "object" && "error" in parsed) {
          friendlyMessage = `${parsed.error} (${parsed.operationType} on ${parsed.path || "database"})`;
        }
      } catch {
      }
      return <div className="min-h-screen bg-[#F8F8F6] flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-white border border-neutral-200 rounded-xl p-8">
            <div className="flex items-center gap-3 text-red-700 mb-4">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <h2 className="text-lg font-semibold tracking-tight text-neutral-900">
                Action could not be completed
              </h2>
            </div>
            <p className="text-sm text-neutral-600 leading-relaxed mb-6 break-words">
              {friendlyMessage}
            </p>
            <button
        type="button"
        onClick={() => {
          this.setState({ hasError: false, errorMessage: "" });
          window.location.reload();
        }}
        className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-neutral-900 rounded-lg hover:bg-neutral-800 transition-colors"
      >
              <RotateCcw className="w-4 h-4" />
              Reload Application
            </button>
          </div>
        </div>;
    }
    return this.props.children;
  }
}
export {
  ErrorBoundary
};
