package com.example.data

import androidx.room.Entity
import androidx.room.PrimaryKey

@Entity(tableName = "b2b_accounts")
data class B2BAccount(
    @PrimaryKey(autoGenerate = true) val id: Int = 0,
    val companyName: String,
    val ein: String,
    // Corporate and legacy account fields are retained in one Room entity.
    val email: String = "",
    val balance: Double = 500000.00,
    val corporateEmail: String = email,
    val isVerified: Boolean = false,
    val operatingCapital: Double = balance,
    val taxReserve: Double = 0.0,
    val taxRemitted: Double = 0.0,
    val timestamp: Long = System.currentTimeMillis()
)
