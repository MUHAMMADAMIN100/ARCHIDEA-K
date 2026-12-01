import { useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { api } from '../api/client';
import { useToast } from './Toast';
import type { Period } from './common';

/**
 * Отчёт собирается из данных всей компании: за всё время это дольше обычного
 * запроса, и стандартные 15 секунд оборвали бы его на полпути.
 */
const REPORT_TIMEOUT_MS = 110_000;

/** Имя файла задаёт сервер; запасное нужно, если прокси скрыл заголовок */
function fileName(header: unknown): string {
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(String(header ?? ''))?.[1];
  try {
    if (encoded) return decodeURIComponent(encoded);
  } catch {
    /* заголовок испорчен по дороге — берём запасное имя */
  }
  return 'Отчёт Archidea.xlsx';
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
 * «Скачать» — отчёт основателя в Excel за период, выбранный на экране.
 *
 * Показывается только основателю (userCanExportReport), но защищает файл не
 * это, а сервер: спрятанную кнопку легко обойти прямым запросом.
 */
export function DownloadReport({ period }: { period: Period }) {
  const toast = useToast();
  const [loading, setLoading] = useState(false);

  const download = async () => {
    if (loading) return;
    setLoading(true);
    try {
      const res = await api.get<Blob>('/owner-report/excel', {
        params: { from: period.from || undefined, to: period.to || undefined },
        responseType: 'blob',
        timeout: REPORT_TIMEOUT_MS,
      });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName(res.headers['content-disposition']);
      // ссылка должна быть на странице: иначе часть браузеров не начнёт загрузку
      document.body.appendChild(a);
      a.click();
      a.remove();
      // Safari на iPhone читает файл уже после клика — сразу освобождать нельзя
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      toast.success('Отчёт скачан');
    } catch (e) {
      toast.error(await errorText(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <button
      type="button"
      onClick={download}
      disabled={loading}
      aria-busy={loading}
      title="Скачать отчёт Excel за выбранный период"
      className="btn-primary h-10 shrink-0"
    >
      {loading ? (
        <Loader2 className="h-4 w-4 animate-spin" />
      ) : (
        <Download className="h-4 w-4" />
      )}
      {loading ? 'Готовим…' : 'Скачать'}
    </button>
  );
}
