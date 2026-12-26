import React from 'react';
import { RotateCcw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    let message = error.message || 'An unexpected error occurred.';
    try {
      const parsed = JSON.parse(message);
      if (parsed && typeof parsed.error === 'string') {
        message = parsed.error;
      }
    } catch {
      // Plain error string
    }
    return { hasError: true, message };
  }

  componentDidCatch(error: Error) {
    console.error('ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-full w-full items-center justify-center bg-[#e9edef] dark:bg-[#0c1317] p-6">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#111b21] border border-black/10 dark:border-white/10 p-6 text-center">
            <h1 className="text-lg font-semibold text-[#111b21] dark:text-[#e9edef]">
              Something went wrong
            </h1>
            <p className="mt-2 text-sm text-[#54656f] dark:text-[#8696a0] break-words">
              {this.state.message}
            </p>
            <button
              onClick={() => window.location.reload()}
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-[#1d6feb] hover:bg-[#1558c4] px-4 py-2 text-sm font-medium text-white transition-colors"
            >
              <RotateCcw className="h-4 w-4" />
              Reload app
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
