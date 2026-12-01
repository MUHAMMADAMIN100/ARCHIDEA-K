import { AuditService } from './audit.service';

/** Сравнению для журнала база не нужна */
const audit = new AuditService(null as never);

describe('сравнение для истории изменений', () => {
  it('смена пароля записывается, но сам пароль не раскрывается', () => {
    const changes = audit.diff(
      { passwordHash: 'старый-хэш' },
      { passwordHash: 'новый-хэш' },
      ['passwordHash'],
    );
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ field: 'passwordHash', before: '***', after: '***' });
    expect(JSON.stringify(changes)).not.toContain('хэш');
  });

  it('пароль не меняли — записи нет', () => {
    expect(
      audit.diff({ passwordHash: 'хэш' }, { passwordHash: 'хэш' }, ['passwordHash']),
    ).toEqual([]);
  });

  it('обычные поля сравниваются как раньше', () => {
    expect(audit.diff({ phone: '1', role: 'A' }, { phone: '2', role: 'A' })).toEqual([
      { field: 'phone', label: 'Телефон', before: '1', after: '2' },
    ]);
  });
});
