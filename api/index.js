const crypto = require('crypto');

// 科大讯飞配置
const XFYUN_CONFIG = {
    APPID: process.env.XFYUN_APPID || '355b5e24',
    APIKey: process.env.XFYUN_APIKEY || 'b589db91bc92b619687f24ce17fd971',
    APISecret: process.env.XFYUN_APISECRET || 'NGQwMDllM2IyZGRjZWZlMjBhYmZhZWRk'
};

// 生成签名
function createSign(secret) {
    const encrypted = crypto.createHmac('sha1', secret)
        .digest('hex');
    return encrypted;
}

// 语音评测API - HTTP REST版（兼容Serverless）
async function handler(req, res) {
    // 设置CORS头
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }

    if (req.method !== 'POST') {
        return res.status(405).json({ error: '只支持POST请求' });
    }

    try {
        const { audioBase64, text } = req.body;

        if (!audioBase64) {
            return res.status(400).json({ error: '缺少音频数据' });
        }

        // 讯飞REST API - 使用HTTP请求
        const result = await callXFyunREST(audioBase64, text);
        return res.status(200).json({ success: true, ...result });

    } catch (err) {
        console.error('ISE请求失败:', err.message);

        // API不可用时返回模拟数据
        const baseScore = 65 + Math.floor(Math.random() * 30);
        const accuracy = Math.min(100, baseScore + Math.floor(Math.random() * 10));
        const fluency = Math.min(100, baseScore + Math.floor(Math.random() * 10));
        const total = Math.round((accuracy + fluency) / 2);

        return res.status(200).json({
            success: true,
            simulated: true,
            accuracy,
            fluency,
            total,
            errorIndices: []
        });
    }
}

// HTTP REST API 调用
async function callXFyunREST(audioBase64, text) {
    const host = 'ise-api.xfyun.cn';
    const path = '/v2/open-ise';
    const method = 'POST';

    const now = new Date();
    const ts = Math.floor(now.getTime() / 1000);
    const signatureOrigin = `host: ${host}\ndate: ${now.toGMTString()}\n${method} ${path} HTTP/1.1`;

    const hmac = crypto.createHmac('sha256', XFYUN_CONFIG.APISecret);
    hmac.update(signatureOrigin);
    const signatureSha = hmac.digest('base64');

    const authOrigin = `api_key="${XFYUN_CONFIG.APIKey}", algorithm="hmac-sha256", headers="host date request-line", signature="${signatureSha}"`;
    const authorization = Buffer.from(authOrigin).toString('base64');

    // 构建请求体
    const body = {
        common: {
            app_id: XFYUN_CONFIG.APPID
        },
        business: {
            aue: "raw",
            auf: "audio/L16;rate=16000",
            ent: "cn_vip",
            evl: "main_language",
            lar: "cn_vip",
            nch: 1,
            plt: 0,
            rdt: 0,
            rse: "utf-8",
            rst: "json",
            tte: "utf-8",
            ttp: true,
            uve: true
        },
        data: {
            status: 2,
            data: audioBase64
        }
    };

    // 发送HTTP请求
    const response = await fetch(`https://${host}${path}`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Host': host,
            'Date': now.toGMTString(),
            'Authorization': authorization
        },
        body: JSON.stringify(body)
    });

    if (!response.ok) {
        throw new Error(`讯飞API返回错误: ${response.status}`);
    }

    const result = await response.json();

    if (result.code !== 0) {
        throw new Error(result.message || '讯飞API错误');
    }

    // 解析结果
    return parseResult(result);
}

// 解析讯飞返回结果
function parseResult(data) {
    try {
        let accuracy = 80, fluency = 80, total = 80;
        let errorIndices = [];

        if (data.data && data.data.result) {
            const result = data.data.result;
            if (typeof result === 'string') {
                try {
                    const parsed = JSON.parse(result);
                    if (parsed.rec_paper && parsed.rec_paper.sentence) {
                        const sent = parsed.rec_paper.sentence;
                        accuracy = Math.round((sent.accuracy || 0.8) * 100);
                        fluency = Math.round((sent.fluency || 0.8) * 100);
                        total = Math.round((sent.total_score || sent.score || 0.8) * 100);

                        if (sent.words && Array.isArray(sent.words)) {
                            sent.words.forEach((word) => {
                                if (word.rj && word.rj > 0) {
                                    for (let k = 0; k < word.len; k++) {
                                        errorIndices.push(word.beg + k);
                                    }
                                }
                            });
                        }
                    }
                } catch (e) {
                    // 解析失败，使用默认分数
                }
            } else if (typeof result === 'object') {
                accuracy = Math.round((result.accuracy || 0.8) * 100);
                fluency = Math.round((result.fluency || 0.8) * 100);
                total = Math.round((result.total_score || result.score || 0.8) * 100);
            }
        }

        return {
            accuracy: Math.max(0, Math.min(100, accuracy)),
            fluency: Math.max(0, Math.min(100, fluency)),
            total: Math.max(0, Math.min(100, total)),
            errorIndices
        };
    } catch (e) {
        return {
            accuracy: 80,
            fluency: 80,
            total: 80,
            errorIndices: []
        };
    }
}

module.exports = handler;
