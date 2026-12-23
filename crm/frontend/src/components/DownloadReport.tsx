import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Download, FileSpreadsheet, FileText, Loader2 } from 'lucide-react';
import { api } from '../api/client';
import { useToast } from './Toast';
import type { Period } from './common';

/**
 * Отчёт собирается из данных всей компании: за всё время это дольше обычного
 * запроса, и стандартные 15 секунд оборвали бы его на полпути.
 */
const REPORT_TIMEOUT_MS = 110_000;

type Format = 'pdf' | 'excel';

/** Что показать в меню и чем назвать файл, если сервер имя не передал */
const FORMATS: Record<
  Format,
  {
    title: string;
    hint: string;
    fallback: string;
    Icon: typeof FileText;
    iconClass: string;
  }
> = {
  pdf: {
    title: 'PDF',
    hint: 'Итоги за период и график на одной странице — удобно читать с телефона и печатать',
    fallback: 'Отчёт Archidea.pdf',
    Icon: FileText,
    iconClass: 'bg-red-50 text-red-600',
  },
  excel: {
    title: 'Excel',
    hint: 'Те же итоги таблицей — цифры можно копировать и считать',
    fallback: 'Отчёт Archidea.xlsx',
    Icon: FileSpreadsheet,
    iconClass: 'bg-emerald-50 text-emerald-700',
  },
};
const ORDER: Format[] = ['pdf', 'excel'];

/** Имя файла задаёт сервер; запасное нужно, если прокси скрыл заголовок */
function fileName(header: unknown, fallback: string): string {
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(String(header ?? ''))?.[1];
  try {
    if (encoded) return decodeURIComponent(encoded);
  } catch {
    /* заголовок испорчен по дороге — берём запасное имя */
  }
  return fallback;
}

/**
 * Понятный текст ошибки.
 *
 * Файл запрашивается как blob, поэтому и ответ с ошибкой приходит файлом:
 * сообщение сервера нужно сначала прочитать из него.
 */
async function errorText(error: any): Promise<string> {
  if (error?.code === 'ECONNABORTED' || error?.code === 'ETIMEDOUT') {
    return 'Отчёт готовится слишком долго. Выберите период короче и попробуйте снова';
  }
  if (!error?.response) return 'Не удалось скачать отчёт. Проверьте интернет и попробуйте снова';
  try {
    const { message } = JSON.parse(await (error.response.data as Blob).text());
    if (typeof message === 'string' && error.response.status < 500) return message;
  } catch {
    /* ответ без текста ошибки */
  }
  return 'Не удалось создать отчёт. Попробуйте ещё раз';
}

/**
 * «Скачать» — отчёт основателя за период, выбранный на экране: PDF или Excel.
 *
 * В обоих файлах одни и те же итоги: PDF — с карточками и графиком для
 * чтения и печати, Excel — таблицей, чтобы цифры можно было считать. Оба
 * собирает сервер из тех же данных, что и плитки экрана.
 *
 * Показывается только основателю (userCanExportReport), но защищает файл не
 * это, а сервер: спрятанную кнопку легко обойти прямым запросом.
 */
export function DownloadReport({ period }: { period: Period }) {
  const toast = useToast();
  const [loading, setLoading] = useState<Format | null>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const close = (focusButton = false) => {
    setOpen(false);
    if (focusButton) buttonRef.current?.focus();
  };

  /*
   * Меню рисуется через портал в body, положение считается от кнопки —
   * как у уведомлений: внутри страницы его могли бы перекрыть графики и
   * закреплённые блоки. На узком экране меню во всю ширину с отступами.
   */
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const b = buttonRef.current?.getBoundingClientRect();
      if (!b) return;
      const edge = 12;
      const vw = window.innerWidth;
      // на телефоне — во всю ширину с ровными отступами, на компьютере — под кнопкой
      const wide = vw >= 640;
      const width = wide ? 320 : vw - edge * 2;
      const left = wide ? Math.max(edge, Math.min(b.left, vw - width - edge)) : edge;
      setPos({ top: b.bottom + 6, left, width });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);

  // открыли меню — фокус на первый пункт, чтобы им можно было управлять с клавиатуры
  useEffect(() => {
    if (open && pos) itemRefs.current[0]?.focus();
  }, [open, pos]);

  const onMenuKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const items = itemRefs.current.filter(Boolean) as HTMLButtonElement[];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') {
      e.preventDefault();
      close(true);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      items[(at + step + items.length) % items.length]?.focus();
    } else if (e.key === 'Tab') {
      close();
    }
  };

  const download = async (format: Format) => {
    if (loading) return;
    close(true);
    setLoading(format);
    try {
      const res = await api.get<Blob>(`/owner-report/${format}`, {
        params: { from: period.from || undefined, to: period.to || undefined },
        responseType: 'blob',
        timeout: REPORT_TIMEOUT_MS,
      });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName(res.headers['content-disposition'], FORMATS[format].fallback);
      // ссылка должна быть на странице: иначе часть браузеров не начнёт загрузку
      document.body.appendChild(a);
      a.click();
      a.remove();
      // Safari на iPhone читает файл уже после клика — сразу освобождать нельзя
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      toast.success(`Отчёт ${FORMATS[format].title} скачан`);
    } catch (e) {
      toast.error(await errorText(e));
    } finally {
      setLoading(null);
    }
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
        disabled={!!loading}
        aria-busy={!!loading}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? 'download-report-menu' : undefined}
        title="Скачать отчёт за выбранный период — PDF или Excel"
        className="btn-primary h-10 shrink-0"
      >
        {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
        {loading ? `Готовим ${FORMATS[loading].title}…` : 'Скачать'}
        {!loading && (
          <ChevronDown
            className={`-mr-1 h-4 w-4 opacity-80 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
          />
        )}
      </button>

      {open &&
        pos &&
        createPortal(
          <>
            {/*
             * Прозрачная подложка под меню: нажатие мимо только закрывает его.
             * Без неё на телефоне палец, закрывая меню, заодно попадал в
             * плитку под ним — и открывалось окно с расшифровкой. Закрываем
             * по click, а не по касанию: иначе браузер дошлёт click до плитки.
             */}
            <div className="fixed inset-0 z-[69]" aria-hidden onClick={() => close()} />
            <div
              ref={menuRef}
              id="download-report-menu"
              role="menu"
              aria-label="В каком виде скачать отчёт"
              onKeyDown={onMenuKey}
              style={{ top: pos.top, left: pos.left, width: pos.width }}
              className="fixed z-[70] animate-drop-in rounded-2xl border border-navy-100 bg-white p-1.5 shadow-pop"
            >
              {ORDER.map((format, i) => {
                const f = FORMATS[format];
                return (
                  <button
                    key={format}
                    ref={(el) => {
                      itemRefs.current[i] = el;
                    }}
                    type="button"
                    role="menuitem"
                    onClick={() => download(format)}
                    className="press flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left outline-none transition-colors hover:bg-navy-50 focus-visible:bg-navy-50 focus-visible:ring-2 focus-visible:ring-brand-500/40"
                  >
                    <span
                      className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${f.iconClass}`}
                    >
                      <f.Icon className="h-5 w-5" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-navy-900">{f.title}</span>
                      <span className="mt-0.5 block text-xs leading-snug text-navy-600">
                        {f.hint}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </>,
          document.body,
        )}
    </>
  );
}
