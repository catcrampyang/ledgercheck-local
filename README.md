# 账合 · LedgerCheck Local

**本地浏览器对账：用两份 CSV 找出漏记、差额和重复流水号。** 无安装、无账号、无服务器、零运行时依赖。结果给人复核，不会写回原单或替你核销。

![账合主要界面：合成的银行与账簿样例](docs/demo.png)

## 一分钟试用

1. 下载或解压整个仓库，双击 `index.html`（现代 Chrome、Edge 等）。
2. 点「载入演示数据」，先看一笔编号匹配、一笔金额不符、一个同额多候选组和一个重复编号组。
3. 导入左右两份 CSV，核对日期、净金额、编号及备注的列映射；设置允许的日期差后，点「开始对账」。
4. 在页面按状态筛选或搜索编号。「导出全部结果 CSV」生成复核清单，保留两边原行号和匹配理由。

源文件与结果留在本机。页面不使用网络请求、不保存历史；请把导出的报告像原始对账材料一样妥善保管。仓库中的 `samples/` 都是合成演示数据。

## 匹配规则

| 状态 | 条件 |
| --- | --- |
| 编号匹配 | 双边同一编号且各出现一次、带符号金额相同、日期差在窗口内 |
| 编号有差异 | 双边唯一编号一致，但金额不同或日期超窗 |
| 编号冲突 | 任一边编号重复，或此编号关联到一条无效记录。该组不参与自动匹配 |
| 待确认 | 至少一边无编号，金额相同，日期在窗口内，双方都只有同一个候选。**不是已匹配** |
| 多候选 / 仅一边 | 多候选不强行合并；无同规候选时显示只在左或右 |
| 无效行 | 列数或日期、金额格式错误。保留来源行号与原因 |

两边都提供了彼此不同的编号时，不会仅因金额一样而撮合。金额用整数分精确比较；不会自动抹掉正负方向或金额差。若两表约定相反，可手动为右表取反。

## 支持范围

- 文件上限：每份 30,000 条，且不超过 10 MiB；支持 UTF-8（含 BOM）、GB18030；常见逗号、分号或制表符分隔。
- 日期：YYYY-MM-DD、YYYY/MM/DD、YYYY年M月D日。不支持未转好的 Excel 序列日期。
- 金额：数字、千分位、前置正负号或负数括号，最多两位小数；必须在同币种、同收支方向下比较。借贷分列需先合并成有符号金额。
- v0.1 只做一对一规则，不做币种转换、分批到账/合并付款、银行票据识别或模糊摘要匹配。请以人工复核为准。
- 报告的非信任文本会进行表格公式保护。Excel 导入编号时请将其设为文本列，避免抹去前导零。

## 开发与贡献

无安装步骤，Node.js 22 或后续版本运行：
```sh
node --test tests/*.test.js
```
欢迎用**合成小样**反馈常见导出格式、漏匹配或重复匹配。见 [CONTRIBUTING.md](CONTRIBUTING.md)。[MIT](LICENSE)。

---

**English.** LedgerCheck Local reconciles two signed-amount CSV exports without uploading or storing them. Open `index.html`, load the synthetic demo, or map your date/amount/reference/memo columns. Exact reference matches are separated from ambiguous or date/amount-only suggestions. Export a review report with source line numbers. The UI is currently Simplified Chinese.
