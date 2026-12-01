import { Component, type ErrorInfo, type ReactNode } from 'react';

export interface StartupErrorBoundaryProps {
  children: ReactNode;
}

interface StartupErrorBoundaryState {
  hasError: boolean;
  errorName: string;
  errorMessage: string;
  componentStack: string;
}

export class StartupErrorBoundary extends Component<
  StartupErrorBoundaryProps,
  StartupErrorBoundaryState
> {
  public state: StartupErrorBoundaryState = {
    hasError: false,
    errorName: '',
    errorMessage: '',
    componentStack: '',
  };

  public static getDerivedStateFromError(error: unknown): Partial<StartupErrorBoundaryState> {
    if (error instanceof Error) {
      return {
        hasError: true,
        errorName: error.name || 'Error',
        errorMessage: error.message || 'خطای ناشناخته هنگام اجرای سامانه',
      };
    }
    return {
      hasError: true,
      errorName: 'StartupError',
      errorMessage: String(error || 'خطای ناشناخته هنگام اجرای سامانه'),
    };
  }

  public componentDidCatch(error: Error, info: ErrorInfo): void {
    this.setState({
      hasError: true,
      errorName: error?.name || 'StartupError',
      errorMessage: error?.message || String(error || 'خطای ناشناخته'),
      componentStack: info?.componentStack?.trim().slice(0, 800) || '',
    });
  }

  private readonly handleReload = (): void => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  private readonly handleGoHome = (): void => {
    this.setState({
      hasError: false,
      errorName: '',
      errorMessage: '',
      componentStack: '',
    });
    if (typeof window !== 'undefined') {
      const baseHref = `${window.location.pathname}${window.location.search}#/`;
      window.history.replaceState(null, '', baseHref);
      window.location.reload();
    }
  };

  public render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const currentLocation =
      typeof window !== 'undefined'
        ? `${window.location.pathname}${window.location.hash || '#/'}`
        : '';

    const detailLines = [
      `${this.state.errorName}: ${this.state.errorMessage}`,
      currentLocation ? `مسیر فعلی: ${currentLocation}` : '',
      this.state.componentStack ? `جزئیات فنی:\n${this.state.componentStack}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    return (
      <div
        dir="rtl"
        role="alert"
        className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-10 text-slate-900"
      >
        <div className="w-full max-w-xl rounded-2xl border border-rose-200 bg-white p-6 shadow-sm sm:p-8">
          <div className="mb-4 flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-xl font-bold text-rose-600">
              !
            </div>
            <div>
              <h1 className="text-lg font-bold text-slate-900 sm:text-xl">
                خطا در بارگذاری اولیه سامانه معراج اندیشه
              </h1>
              <p className="mt-1 text-xs text-slate-500">
                به‌جای صفحه سفید، گزارش خطا برای عیب‌یابی نمایش داده شده است.
              </p>
            </div>
          </div>

          <p className="mb-4 text-sm leading-7 text-slate-700">
            هنگام راه‌اندازی رابط کاربری خطایی رخ داد. می‌توانید صفحه را دوباره بارگذاری کنید یا به
            صفحه اصلی بازگردید.
          </p>

          <pre
            dir="ltr"
            className="mb-6 max-h-56 overflow-auto rounded-xl border border-slate-200 bg-slate-900 p-4 text-left font-mono text-xs leading-6 text-slate-100 whitespace-pre-wrap break-words"
          >
            {detailLines}
          </pre>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={this.handleReload}
              className="rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-teal-800"
            >
              تلاش مجدد
            </button>
            <button
              type="button"
              onClick={this.handleGoHome}
              className="rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-100"
            >
              بازگشت به صفحه اصلی
            </button>
          </div>
        </div>
      </div>
    );
  }
}
