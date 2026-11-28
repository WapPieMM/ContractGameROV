const { getSettings } = require('./db');

function formatMoney(n) {
  const num = Number(n || 0);
  return num.toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

function formatThaiDateTime(iso) {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleString('th-TH', {
      timeZone: 'Asia/Bangkok',
      dateStyle: 'medium',
      timeStyle: 'medium'
    });
  } catch {
    return iso;
  }
}

async function sendDiscordWebhook(webhookUrl, contract, baseUrl) {
  if (!webhookUrl) return { skipped: true };

  const contractLink = `${baseUrl}/c/${contract.token}`;
  const adminLink = `${baseUrl}/admin`;
  const effectiveIp = contract.public_ip && contract.public_ip !== contract.signed_ip
    ? `${contract.signed_ip} (Public: ${contract.public_ip})`
    : (contract.signed_ip || '-');

  const payload = {
    username: 'ระบบสัญญาผ่อนไอดีเกม RoV',
    embeds: [
      {
        title: `ลงนามใบสัญญาสำเร็จ: ${contract.contract_no}`,
        url: contractLink,
        color: 0x1e40af,
        fields: [
          {
            name: 'ผู้ทำสัญญา (ผู้ซื้อ)',
            value: [
              `**${contract.buyer_fullname || '-'}** (${contract.buyer_nickname || '-'}, อายุ ${contract.buyer_age || '-'} ปี)`,
              `โทร: \`${contract.buyer_phone || '-'}\``,
              `โซเชียล: ${contract.buyer_contact_channel || '-'}`,
              contract.bank_name || contract.bank_account_no
                ? `บัญชีโอนเงิน: **${contract.bank_name || '-'}** \`${contract.bank_account_no || '-'}\` (${contract.bank_account_name || '-'})`
                : null
            ].filter(Boolean).join('\n'),
            inline: false
          },
          {
            name: 'รายละเอียดไอดีเกม & ยอดผ่อน',
            value: contract.account_code || contract.total_price > 0
              ? `รหัส/ชื่อไอดี: **${contract.account_code || contract.game_name || 'RoV'}**\nราคาเต็ม: **฿${formatMoney(contract.total_price)}** | ดาวน์: **฿${formatMoney(contract.down_payment)}**\nยอดค้างผ่อน: **฿${formatMoney(contract.remaining_balance)}** (${contract.installment_count || 1} งวด × ฿${formatMoney(contract.installment_amount)})`
              : 'แบบฟอร์มยืนยันตัวตนทั่วไป (ไม่ได้ระบุยอดในลิงก์)',
            inline: false
          },
          {
            name: 'ผู้ติดต่อสำรอง',
            value: `${contract.emergency_name || '-'} (${contract.emergency_relation || '-'}) • โทร \`${contract.emergency_phone || '-'}\`\nสถานะการรับทราบ: ${contract.emergency_aware || '-'}`,
            inline: false
          },
          {
            name: 'หลักฐานทางอิเล็กทรอนิกส์ (IP & เวลา)',
            value: `IP Address: \`${effectiveIp}\`\nอุปกรณ์: ${contract.device_summary || '-'}\nเวลาลงนาม: ${formatThaiDateTime(contract.signed_at)}\nSHA-256: \`${(contract.document_hash || '').slice(0, 24)}...\``,
            inline: false
          },
          {
            name: 'ลิงก์จัดการเอกสาร',
            value: `[เปิดดู/ดาวน์โหลดใบสัญญา](${contractLink}) | [เข้าหน้าแอดมิน](${adminLink})`,
            inline: false
          }
        ],
        footer: {
          text: 'RoV Installment E-Contract Verification System'
        },
        timestamp: contract.signed_at || new Date().toISOString()
      }
    ]
  };

  const res = await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Discord Webhook ตอบกลับด้วยสถานะ ${res.status}: ${errText.slice(0, 200)}`);
  }

  return { ok: true };
}

async function sendLineMessagingApi(channelToken, targetId, messageText) {
  const res = await fetch('https://api.line.me/v2/bot/message/push', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${channelToken}`
    },
    body: JSON.stringify({
      to: targetId,
      messages: [{ type: 'text', text: messageText }]
    })
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`LINE Messaging API ตอบกลับด้วยสถานะ ${res.status}: ${errText.slice(0, 200)}`);
  }
  return { ok: true };
}

async function sendLineNotify(notifyToken, messageText) {
  const params = new URLSearchParams({ message: messageText });
  const res = await fetch('https://notify-api.line.me/api/notify', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: `Bearer ${notifyToken}`
    },
    body: params.toString()
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`LINE Notify ตอบกลับด้วยสถานะ ${res.status}: ${errText.slice(0, 200)}`);
  }
  return { ok: true };
}

function buildLineSummaryText(contract, baseUrl) {
  const effectiveIp = contract.public_ip && contract.public_ip !== contract.signed_ip
    ? `${contract.signed_ip} (Public: ${contract.public_ip})`
    : (contract.signed_ip || '-');

  const lines = [
    `📄 สัญญาผ่อนไอดีเกมลงนามแล้ว`,
    `เลขที่: ${contract.contract_no}`,
    `ผู้ซื้อ: ${contract.buyer_fullname} (${contract.buyer_nickname}, ${contract.buyer_age} ปี)`,
    `โทร: ${contract.buyer_phone}`,
    `โซเชียล: ${contract.buyer_contact_channel}`
  ];

  if (contract.bank_name || contract.bank_account_no) {
    lines.push(`บัญชีโอนเงิน: ${contract.bank_name} ${contract.bank_account_no} (${contract.bank_account_name})`);
  }

  if (contract.account_code || contract.total_price > 0) {
    lines.push(`ไอดี: ${contract.account_code || contract.game_name}`);
    lines.push(`ราคา: ฿${formatMoney(contract.total_price)} | ดาวน์: ฿${formatMoney(contract.down_payment)}`);
    lines.push(`ค้างผ่อน: ฿${formatMoney(contract.remaining_balance)} (${contract.installment_count} งวด × ฿${formatMoney(contract.installment_amount)})`);
  }

  lines.push(`ผู้ติดต่อสำรอง: ${contract.emergency_name} (${contract.emergency_relation}) ${contract.emergency_phone}`);
  lines.push(`IP: ${effectiveIp}`);
  lines.push(`เวลา: ${formatThaiDateTime(contract.signed_at)}`);
  lines.push(`ดูใบสัญญา: ${baseUrl}/c/${contract.token}`);

  return lines.join('\n');
}

async function notifyContractSigned(contract, baseUrl) {
  const settings = await getSettings();
  const results = {};

  if (settings.discord_webhook_url) {
    try {
      await sendDiscordWebhook(settings.discord_webhook_url.trim(), contract, baseUrl);
      results.discord = 'ok';
    } catch (err) {
      console.error('[Notify] Discord error:', err.message);
      results.discord = err.message;
    }
  }

  const lineText = buildLineSummaryText(contract, baseUrl);

  if (settings.line_channel_token && settings.line_target_id) {
    try {
      await sendLineMessagingApi(
        settings.line_channel_token.trim(),
        settings.line_target_id.trim(),
        lineText
      );
      results.lineMessaging = 'ok';
    } catch (err) {
      console.error('[Notify] LINE Messaging API error:', err.message);
      results.lineMessaging = err.message;
    }
  }

  if (settings.line_notify_token) {
    try {
      await sendLineNotify(settings.line_notify_token.trim(), '\n' + lineText);
      results.lineNotify = 'ok';
    } catch (err) {
      console.error('[Notify] LINE Notify error:', err.message);
      results.lineNotify = err.message;
    }
  }

  return results;
}

module.exports = {
  sendDiscordWebhook,
  sendLineMessagingApi,
  sendLineNotify,
  notifyContractSigned
};
