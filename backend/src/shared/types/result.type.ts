// Kết quả thành công: phải có data, không có error
export type ResultSuccess<T> = {
    success: true;
    data: T;
};

// Kết quả thất bại: không có data, phải có error
export type ResultError = {
    success: false;
    error: string;
};

// Kết quả cuối cùng: hoặc thành công hoặc thất bại
export type Result<T> = ResultSuccess<T> | ResultError;

// Hàm factory tiện dụng
export const ok = <T>(data: T): Result<T> => ({ success: true, data });
export const fail = (error: string): Result<never> => ({ success: false, error });
