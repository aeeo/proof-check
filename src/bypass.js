/**
 * 「仍要发送」的一次性放行状态。
 *
 * 只绑定“当前输入框 + 当前这一条文本”：改一个字、换一个输入框、
 * 改设置或重新校验后都不再匹配。这里不记录时间，杜绝全局时间窗。
 */
export function createBypass() {
  let draft = null;
  return {
    arm(editor, text) {
      draft = { editor, text };
    },
    clear() {
      draft = null;
    },
    matches(editor, text) {
      return draft !== null && draft.editor === editor && draft.text === text;
    },
  };
}
