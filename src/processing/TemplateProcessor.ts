import { Logger } from '../utils/Logger';

export class TemplateProcessor {
    private logger: Logger;

    constructor(logger: Logger) {
        this.logger = logger;
    }

    /**
     * 处理模板替换
     * 支持的语法：
     * - $1, $2, ... : 正向参数引用
     * - $-1, $-2, ... : 反向参数引用
     * - ${n:default} : 带默认值的参数
     * - $cursor : 光标位置标记
     */
    process(template: string, parameters: string[]): string {
        this.logger.debug(`处理模板: "${template}", 参数:`, parameters);

        let result = template;

        // 处理带默认值的参数 ${n:default} 和 ${-n:default}
        result = result.replace(/\$\{(-?\d+):([^}]*)\}/g, (match, indexStr, defaultValue) => {
            const index = parseInt(indexStr);
            const param = this.getParameter(parameters, index);
            return param !== undefined ? param : defaultValue;
        });

        // 处理简单的参数引用 $n 和 $-n
        result = result.replace(/\$(-?\d+)/g, (match, indexStr) => {
            const index = parseInt(indexStr);
            const param = this.getParameter(parameters, index);
            return param !== undefined ? param : match; // 如果参数不存在，保持原样
        });

        this.logger.debug(`模板处理结果: "${result}"`);
        return result;
    }

    /**
     * 处理模板替换并返回多光标位置信息
     * @param template 模板字符串
     * @param parameters 参数数组
     * @returns 处理结果和光标位置数组
     */
    processWithCursors(template: string, parameters: string[]): {
        text: string;
        cursorPositions: number[];
    } {
        this.logger.debug(`处理带多光标的模板: "${template}", 参数:`, parameters);

        let result = template;
        const cursorPositions: number[] = [];

        // 处理带默认值的参数 ${n:default} 和 ${-n:default}
        result = result.replace(/\$\{(-?\d+):([^}]*)\}/g, (match, indexStr, defaultValue) => {
            const index = parseInt(indexStr);
            const param = this.getParameter(parameters, index);
            return param !== undefined ? param : defaultValue;
        });

        // 处理简单的参数引用 $n 和 $-n
        result = result.replace(/\$(-?\d+)/g, (match, indexStr) => {
            const index = parseInt(indexStr);
            const param = this.getParameter(parameters, index);
            return param !== undefined ? param : match; // 如果参数不存在，保持原样
        });

        // 收集所有$cursor位置
        const cursorMarker = '$cursor';
        const parts = result.split(cursorMarker);

        // 计算每个光标的实际位置
        let currentPos = 0;
        for (let i = 0; i < parts.length - 1; i++) {
            currentPos += parts[i].length;
            cursorPositions.push(currentPos);
        }

        // 移除所有光标标记
        result = parts.join('');

        this.logger.debug(`多光标模板处理结果: "${result}", 光标位置:`, cursorPositions);
        return {
            text: result,
            cursorPositions: cursorPositions
        };
    }

    /**
     * 获取参数值
     * @param parameters 参数数组
     * @param index 参数索引（正数为正向索引，负数为反向索引）
     */
    private getParameter(parameters: string[], index: number): string | undefined {
        if (index > 0) {
            // 正向索引：$1, $2, ...（从1开始）
            return parameters[index - 1];
        } else if (index < 0) {
            // 反向索引：$-1, $-2, ...（从末尾开始）
            const reverseIndex = parameters.length + index;
            return reverseIndex >= 0 ? parameters[reverseIndex] : undefined;
        }

        return undefined;
    }

    /**
     * 验证模板语法
     */
    validateTemplate(template: string): { valid: boolean; errors: string[] } {
        const errors: string[] = [];

        // 检查未闭合的大括号
        const openBraces = (template.match(/\$\{/g) || []).length;
        const closeBraces = (template.match(/\}/g) || []).length;

        if (openBraces !== closeBraces) {
            errors.push('模板中存在未闭合的大括号');
        }

        // 检查参数引用格式
        const paramRefs = template.match(/\$(-?\d+|\{-?\d+:[^}]*\})/g) || [];
        for (const ref of paramRefs) {
            if (ref.startsWith('${')) {
                // 检查带默认值的参数格式
                const match = ref.match(/\$\{(-?\d+):([^}]*)\}/);
                if (!match) {
                    errors.push(`无效的参数引用格式: ${ref}`);
                } else {
                    const index = parseInt(match[1]);
                    if (index === 0) {
                        errors.push(`参数索引不能为0: ${ref}`);
                    }
                }
            } else {
                // 检查简单参数引用格式
                const match = ref.match(/\$(-?\d+)/);
                if (!match) {
                    errors.push(`无效的参数引用格式: ${ref}`);
                } else {
                    const index = parseInt(match[1]);
                    if (index === 0) {
                        errors.push(`参数索引不能为0: ${ref}`);
                    }
                }
            }
        }

        return {
            valid: errors.length === 0,
            errors
        };
    }

    /**
     * 获取模板中使用的参数索引列表
     */
    getUsedParameterIndices(template: string): number[] {
        const indices: Set<number> = new Set();

        // 匹配所有参数引用
        const paramRefs = template.match(/\$(-?\d+|\{-?\d+:[^}]*\})/g) || [];

        for (const ref of paramRefs) {
            let indexStr: string;

            if (ref.startsWith('${')) {
                const match = ref.match(/\$\{(-?\d+):/);
                if (match) {
                    indexStr = match[1];
                }
            } else {
                const match = ref.match(/\$(-?\d+)/);
                if (match) {
                    indexStr = match[1];
                }
            }

            if (indexStr!) {
                const index = parseInt(indexStr);
                if (index !== 0) {
                    indices.add(index);
                }
            }
        }

        return Array.from(indices).sort((a, b) => a - b);
    }

    /**
     * 预览模板处理结果（用于调试）
     */
    preview(template: string, parameters: string[]): {
        result: string;
        usedIndices: number[];
        validation: { valid: boolean; errors: string[] };
    } {
        return {
            result: this.process(template, parameters),
            usedIndices: this.getUsedParameterIndices(template),
            validation: this.validateTemplate(template)
        };
    }
}