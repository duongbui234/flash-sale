export enum CurrencyCode {
    VND = 'VND',
    USD = 'USD',
}

export class Money {
    // Private constructor → chỉ tạo qua factory method
    private constructor(
        private readonly _amount: number, // integer, đơn vị: đồng
        private readonly _currency: CurrencyCode,
    ) {
        // Validate ngay khi tạo
        if (!Number.isInteger(_amount)) {
            throw new Error(`Money amount must be integer, got: ${_amount}`);
        }
        if (_amount < 0) {
            throw new Error(`Money amount cannot be negative: ${_amount}`);
        }
    }

    // ✅ Factory methods
    static of(amount: number, currency: CurrencyCode = CurrencyCode.VND): Money {
        return new Money(Math.round(amount), currency); // round để handle float input từ API
    }

    static zero(currency: CurrencyCode = CurrencyCode.VND): Money {
        return new Money(0, currency);
    }

    // ✅ Arithmetic — throw nếu currency mismatch
    add(other: Money): Money {
        this.assertSameCurrency(other);
        return new Money(this._amount + other._amount, this._currency);
    }

    subtract(other: Money): Money {
        this.assertSameCurrency(other);
        const result = this._amount - other._amount;
        if (result < 0) throw new Error('Money cannot be negative after subtraction');
        return new Money(result, this._currency);
    }

    multiply(factor: number): Money {
        // Math.round để giữ integer sau multiplication
        return new Money(Math.round(this._amount * factor), this._currency);
    }

    // Discount percentage (0-100)
    applyDiscount(percentOff: number): Money {
        if (percentOff < 0 || percentOff > 100) throw new Error('Invalid discount');
        return this.multiply((100 - percentOff) / 100);
    }

    // ✅ Comparison
    isGreaterThan(other: Money): boolean {
        this.assertSameCurrency(other);
        return this._amount > other._amount;
    }

    equals(other: Money): boolean {
        return this._amount === other._amount && this._currency === other._currency;
    }

    // ✅ Display — chỉ dùng khi render UI
    toDisplay(): string {
        // 99000 → "99,000 ₫"
        return new Intl.NumberFormat('vi-VN', {
            style: 'currency',
            currency: this._currency,
        }).format(this._amount);
    }

    // ✅ Serialization — cho API response và DB
    get amount(): number {
        return this._amount;
    }
    get currency(): CurrencyCode {
        return this._currency;
    }

    toJSON(): { amount: number; currency: string } {
        return { amount: this._amount, currency: this._currency };
    }

    private assertSameCurrency(other: Money): void {
        if (this._currency !== other._currency) {
            throw new Error(`Currency mismatch: ${this._currency} vs ${other._currency}`);
        }
    }
}
