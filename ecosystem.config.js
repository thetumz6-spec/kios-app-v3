module.exports = {
  apps: [
    {
      name: 'kios-app-api',
      script: 'app.js',
      // ใช้ 1 instance เท่านั้น เนื่องจากระบบมี background jobs (dashboard, reclaim, authenPCU, heartbeat check)
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      max_memory_restart: '1G',
      kill_timeout: 10000,
      env: {
        NODE_ENV: 'production',
        TZ: 'Asia/Bangkok',
      },
      out_file: './logs/out.log',
      error_file: './logs/error.log',
      merge_logs: true,
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
    },
  ],
};
