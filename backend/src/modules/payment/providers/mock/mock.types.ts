// Mock IPN payload — mimic VNPay shape but with mock_ prefix
export interface MockIPNPayload {
    mock_TxnRef: string;
    mock_TransactionNo: string;
    mock_Amount: string;
    mock_ResponseCode: string;
    mock_TransactionStatus: string;
    mock_PayDate: string;
    mock_SecureHash: string;
    [key: string]: string;
}

// BullMQ job data cho auto-confirm
export interface MockConfirmJobData {
    paymentId: string;
    amount: string;
    providerTxnId: string;
}
