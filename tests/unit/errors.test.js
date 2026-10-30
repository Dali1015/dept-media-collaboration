const { CODES, BizError, ok, err, fail } = require('../../cloudfunctions/_shared/errors');

describe('错误码与响应包装（T013、contracts 错误码枚举）', () => {
  test('稳定错误码枚举齐备', () => {
    expect(CODES.AUTH_NOT_BOUND).toBe('AUTH_NOT_BOUND');
    expect(CODES.INV_USED).toBe('INV_USED');
    expect(CODES.CLAIM_NO_QUOTA).toBe('CLAIM_NO_QUOTA');
    expect(CODES.DEL_SELF_REVIEW).toBe('DEL_SELF_REVIEW');
    expect(CODES.CLOSE_BLOCKED).toBe('CLOSE_BLOCKED');
    expect(CODES.CONF_ALREADY_INIT).toBe('CONF_ALREADY_INIT');
    expect(CODES.GEN_INTERNAL).toBe('GEN_INTERNAL');
  });

  test('ok 包装成功响应', () => {
    expect(ok({ memberId: 'm1' })).toEqual({ ok: true, data: { memberId: 'm1' } });
    expect(ok()).toEqual({ ok: true, data: {} });
  });

  test('err 包装失败响应且携带稳定错误码', () => {
    const res = err('AUTH_DENIED', 'forbidden');
    expect(res.ok).toBe(false);
    expect(res.error.code).toBe('AUTH_DENIED');
  });

  test('fail 抛出携带错误码的异常', () => {
    expect(() => fail('CLAIM_DUP', 'dup')).toThrow(BizError);
    try {
      fail('CLAIM_DUP', 'dup');
    } catch (e) {
      expect(e.code).toBe('CLAIM_DUP');
      expect(e.name).toBe('BizError');
    }
  });
});
