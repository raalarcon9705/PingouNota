import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  logger,
  getRecentLogs,
  exportLogsAsText,
  downloadLogFile,
  clearLogs,
  formatLogEntry,
  installConsoleLoggerInterceptor,
  _resetMemoryLogsForTesting,
  type LogEntry,
} from '../../src/services/logger';

describe('Local File Logging System (logger.ts)', () => {
  beforeEach(() => {
    _resetMemoryLogsForTesting();
    vi.restoreAllMocks();
  });

  it('records info, warn, error, and debug entries into memory buffer', async () => {
    logger.info('Iniciando sincronização');
    logger.warn('Tomador com dados incompletos', { takerId: '123' });
    logger.error('Falha de rede com Adaflow', { status: 500 });
    logger.debug('Detalhes do payload', { id: 1 });

    const logs = await getRecentLogs();
    expect(logs).toHaveLength(4);

    expect(logs[0]?.level).toBe('info');
    expect(logs[0]?.message).toBe('Iniciando sincronização');

    expect(logs[1]?.level).toBe('warn');
    expect(logs[1]?.message).toBe('Tomador com dados incompletos');
    expect(logs[1]?.context).toEqual({ takerId: '123' });

    expect(logs[2]?.level).toBe('error');
    expect(logs[2]?.message).toBe('Falha de rede com Adaflow');

    expect(logs[3]?.level).toBe('debug');
    expect(logs[3]?.message).toBe('Detalhes do payload');
  });

  it('maintains circular buffer capped at 1000 entries', async () => {
    for (let i = 0; i < 1050; i++) {
      logger.info(`Log message ${i}`);
    }

    const logs = await getRecentLogs();
    expect(logs).toHaveLength(1000);
    // Oldest 50 entries should have been evicted
    expect(logs[0]?.message).toBe('Log message 50');
    expect(logs[999]?.message).toBe('Log message 1049');
  });

  it('formats log entries cleanly with timestamp, level, message, and context', () => {
    const entry: LogEntry = {
      timestamp: '2026-11-29T16:00:00.000Z',
      level: 'info',
      message: 'Nota conciliada com sucesso',
      context: { nfse: 78, paymentId: '932162415' },
    };

    const formatted = formatLogEntry(entry);
    expect(formatted).toBe(
      '[2026-11-29T16:00:00.000Z] [INFO] Nota conciliada com sucesso {"nfse":78,"paymentId":"932162415"}',
    );
  });

  it('exports logs as multiline text format', async () => {
    logger.info('Primeiro evento');
    logger.warn('Segundo evento');

    const text = await exportLogsAsText();
    expect(text).toContain('[INFO] Primeiro evento');
    expect(text).toContain('[WARN] Segundo evento');
    expect(text.split('\n')).toHaveLength(2);
  });

  it('clears logs from memory buffer', async () => {
    logger.info('Mensagem antes de limpar');
    expect(await getRecentLogs()).toHaveLength(1);

    await clearLogs();
    expect(await getRecentLogs()).toHaveLength(0);
  });

  it('attempts to auto-forward logs to http://127.0.0.1:3210/log in non-blocking manner', () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchMock);

    logger.info('Evento para encaminhar', { key: 'val' });

    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:3210/log',
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      }),
    );
  });

  it('downloads log file via anchor tag creation and URL revocation', async () => {
    logger.info('Log para download');

    const appendChildMock = vi.spyOn(document.body, 'appendChild');
    const removeChildMock = vi.spyOn(document.body, 'removeChild');
    const clickMock = vi.fn();

    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      const el = origCreateElement(tagName);
      if (tagName === 'a') {
        el.click = clickMock;
      }
      return el;
    });

    const createObjectURLMock = vi.fn().mockReturnValue('blob:test-log-url');
    const revokeObjectURLMock = vi.fn();
    vi.stubGlobal('URL', {
      createObjectURL: createObjectURLMock,
      revokeObjectURL: revokeObjectURLMock,
    });

    await downloadLogFile('pingounota.log');

    expect(appendChildMock).toHaveBeenCalled();
    expect(removeChildMock).toHaveBeenCalled();
    expect(clickMock).toHaveBeenCalled();
    expect(createObjectURLMock).toHaveBeenCalled();
    expect(revokeObjectURLMock).toHaveBeenCalledWith('blob:test-log-url');
  });

  it('intercepts console.info/warn/error/debug when installConsoleLoggerInterceptor is installed without double-recording logger calls', async () => {
    installConsoleLoggerInterceptor();

    console.info('[PingouNota:Adaflow] Teste de interceptação de console', { page: 1 });
    logger.info('Chamada direta via logger');

    const logs = await getRecentLogs();
    expect(logs).toHaveLength(2);
    expect(logs[0]?.message).toContain('[PingouNota:Adaflow] Teste de interceptação de console');
    expect(logs[1]?.message).toBe('Chamada direta via logger');
  });
});
