import axios from "axios";

export const apiClient = axios.create({
  baseURL: process.env.NEXT_PUBLIC_API_URL || "http://localhost:3000/api/v1",
  // Quan trọng: tính năng cho phép đính kèm Cookie
  // trong những giao dịch xuyên biên giới (CORS) giữa Cổng 5173 và 3000
  withCredentials: true,
  headers: {
    "Content-Type": "application/json",
  },
});

// Bộ đánh chặn trước khi máy bay cất cánh (Request Interceptor)
apiClient.interceptors.request.use(
  (config) => {
    // Phase 2: Tại đây chúng ta sẽ lôi Token JWT ra để nhồi vào header.
    // Hiện tại tạm để trống.
    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

// Bộ đánh chặn lúc MÁY BAY hạ cánh mang theo kết quả (Response Interceptor)
apiClient.interceptors.response.use(
  (response) => {
    // Nếu NestJS báo thành công 200 => Trả thẳng cục data ra ngoài, bớt một tầng `.data` lồng nhau.
    return response.data;
  },
  async (error) => {
    // Phase 2: Tại đây chúng ta sẽ bắt mã 401 để tự móc ra vũ khí bí mật - Token Xoay vòng (Token Rotation)
    // Tạm thời chỉ bắn log lỗi ném ra.
    return Promise.reject(error);
  }
);